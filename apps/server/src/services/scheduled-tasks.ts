// 对话定时任务：调度计算 + 任务执行器 + 60s 轮询调度器
// 定时任务通过后端 createTask 走完整 ReAct 循环（含工具执行），
// 排除 UI 交互工具（ask_user 等），页面没开也能独立运行。
import { v4 as uuid } from 'uuid';
import { spawn } from 'node:child_process';
import { db } from '../db.js';
import { createTask, buildSystemPromptForBackend, buildToolsForBackend, loadAgentModelParams } from '../llm-task-manager.js';
import { startWorkflowRun, resolveBundleFromDb, type WorkflowRunBundle } from '../workflow-runner.js';
import { buildWorkflowInputFieldDefs } from './workflow-delegate.js';
import { createLogger } from './logger.js';
import { resolveFirstModel } from './model-pools.js';
import { TOKEN_DEAD_PLATFORM_IDS_SQL } from './token-pool.js';
import { modelPriorityOrderSql } from './model-ranking.js';
import { startScheduledRunbookExecution } from '../plugins/ops-shell.js';
import { getAutomationScript } from './automation.js';
import { startAutomationRun } from './automation-runner.js';
import { cancelAgentJob, createAgentJob } from './agent-jobs.js';
import { userIsSuperAdmin } from '../rbac.js';
import { ensureUserSandboxRoot, getExecutionProfile, isHostedNetworkProfile, type ExecutionProfile } from '../execution-profile.js';
import { checkBackgroundTaskCommand } from './host-command-guard.js';
import { acquireClusterLease, releaseClusterLease } from './cluster-leader-lease.js';
import { getLeaseOwner } from './task-lease-store.js';
import { tickWebWatches } from './web-watch.js';
const logger = createLogger('scheduled-tasks');

const MINUTE_MS = 60_000;
const SCHEDULER_LEASE_NAME = 'scheduled-task-scheduler';
const SCHEDULER_ELECTION_MS = 10_000;
const SCHEDULER_LEASE_TTL_MS = 45_000;

export function effectiveTaskExecutionProfile(
  task: any,
  requestedProfile?: ExecutionProfile,
): ExecutionProfile {
  return isHostedNetworkProfile(getExecutionProfile())
    || requestedProfile === 'hosted_network'
    || task?.execution_profile === 'hosted_network'
    ? 'hosted_network'
    : 'local_desktop';
}

// 解析 cron 单字段（支持 * 、星号步进 /n、a、a-b、a-b/n、逗号列表），返回允许值列表；非法返回 null
function parseCronField(field: string, min: number, max: number): number[] | null {
  const values = new Set<number>();
  for (const part of field.split(',')) {
    const m = part.trim().match(/^(\*|\d+|\d+-\d+)(?:\/(\d+))?$/);
    if (!m) return null;
    const [, range, stepRaw] = m;
    const step = stepRaw ? parseInt(stepRaw, 10) : 1;
    if (!step || step < 1) return null;
    let lo = min;
    let hi = max;
    if (range !== '*') {
      if (range.includes('-')) {
        const [a, b] = range.split('-').map((x) => parseInt(x, 10));
        lo = a;
        hi = b;
      } else {
        lo = hi = parseInt(range, 10);
      }
      if (lo < min || hi > max || lo > hi) return null;
    }
    for (let v = lo; v <= hi; v += step) values.add(v);
  }
  return values.size ? [...values].sort((a, b) => a - b) : null;
}

/**
 * 计算 5 字段（分 时 日 月 周，分钟粒度）cron 表达式在 from 之后的下一次触发时间。
 * 轻量实现：日/周为 AND 语义（本项目的"每天 HH:MM"场景不受影响）；非法返回 null。
 */
export function nextCronTime(expr: string, from: number): number | null {
  const fields = expr.trim().split(/\s+/);
  if (fields.length !== 5) return null;
  const minutes = parseCronField(fields[0], 0, 59);
  const hours = parseCronField(fields[1], 0, 23);
  const days = parseCronField(fields[2], 1, 31);
  const months = parseCronField(fields[3], 1, 12);
  let dows = parseCronField(fields[4], 0, 7);
  if (dows) dows = [...new Set(dows.map((v) => v % 7))]; // cron 的 7 也表示周日
  if (!minutes || !hours || !days || !months || !dows) return null;

  const cursor = new Date(from);
  cursor.setSeconds(0, 0);
  cursor.setMinutes(cursor.getMinutes() + 1); // 从下一分钟边界开始
  // 最多向后扫描一年，覆盖"2月30日"这类永不匹配的表达式
  for (let i = 0; i < 366 * 24 * 60; i++) {
    if (
      minutes.includes(cursor.getMinutes()) &&
      hours.includes(cursor.getHours()) &&
      days.includes(cursor.getDate()) &&
      months.includes(cursor.getMonth() + 1) &&
      dows.includes(cursor.getDay())
    ) {
      return cursor.getTime();
    }
    cursor.setMinutes(cursor.getMinutes() + 1);
  }
  return null;
}

// ===== 新调度模型（对齐 WorkBuddy：周期 / 间隔 + 有效期） =====
interface ScheduleConfig {
  mode: 'cycle' | 'interval';
  type?: 'once' | 'daily' | 'weekly' | 'biweekly' | 'monthly' | 'yearly';
  datetime?: number;
  time?: string; // "HH:mm"
  dayOfWeek?: number; // 0-6，0=周日（JS getDay 语义）
  anchor?: number; // 双周基准时间戳（创建时间）
  dayOfMonth?: number;
  month?: number; // 1-12
  days?: number;
  hours?: number;
  minutes?: number;
  daysOfWeek?: number[]; // 0-6 白名单
}

function parseTime(time?: string): { h: number; m: number } | null {
  if (!time) return null;
  const mm = time.match(/^(\d{1,2}):(\d{1,2})$/);
  if (!mm) return null;
  const h = parseInt(mm[1], 10);
  const m = parseInt(mm[2], 10);
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return { h, m };
}

/** 解析 schedule_json；非法返回 null */
export function parseSchedule(raw?: string | null): ScheduleConfig | null {
  if (!raw) return null;
  try {
    const s = JSON.parse(raw);
    return s && typeof s === 'object' ? (s as ScheduleConfig) : null;
  } catch {
    return null;
  }
}

/** 计算 schedule 在 from 之后的下一次触发时间；无效返回 null */
export function computeNextFromSchedule(schedule: ScheduleConfig, from: number): number | null {
  if (!schedule) return null;
  if (schedule.mode === 'interval') {
    const totalMin = (schedule.days || 0) * 24 * 60 + (schedule.hours || 0) * 60 + (schedule.minutes || 0);
    if (totalMin <= 0) return null;
    const stepMs = totalMin * MINUTE_MS;
    let t = from + stepMs;
    const dows = schedule.daysOfWeek && schedule.daysOfWeek.length ? schedule.daysOfWeek : null;
    if (!dows) return t;
    for (let i = 0; i < 366 * 24 * 60; i++) {
      if (dows.includes(new Date(t).getDay())) return t;
      t += stepMs;
    }
    return null;
  }
  if (schedule.type === 'once') {
    return schedule.datetime && schedule.datetime > from ? schedule.datetime : null;
  }
  const tp = parseTime(schedule.time);
  if (!tp) return null;
  const base = new Date(from);
  switch (schedule.type) {
    case 'daily': {
      const d = new Date(base);
      d.setHours(tp.h, tp.m, 0, 0);
      if (d.getTime() <= from) d.setDate(d.getDate() + 1);
      return d.getTime();
    }
    case 'weekly': {
      const dow = (((schedule.dayOfWeek ?? 0) % 7) + 7) % 7;
      const d = new Date(base);
      d.setHours(tp.h, tp.m, 0, 0);
      let diff = (dow - d.getDay() + 7) % 7;
      if (diff === 0 && d.getTime() <= from) diff = 7;
      d.setDate(d.getDate() + diff);
      return d.getTime();
    }
    case 'biweekly': {
      const dow = (((schedule.dayOfWeek ?? 0) % 7) + 7) % 7;
      const anchor = schedule.anchor || base.getTime();
      const a = new Date(anchor);
      a.setHours(tp.h, tp.m, 0, 0);
      const diff = (dow - a.getDay() + 7) % 7;
      a.setDate(a.getDate() + diff);
      let t = a.getTime();
      while (t <= from) t += 14 * 24 * 60 * MINUTE_MS;
      return t;
    }
    case 'monthly': {
      const dom = schedule.dayOfMonth ?? 1;
      let d = new Date(base.getFullYear(), base.getMonth(), dom, tp.h, tp.m, 0, 0);
      if (d.getTime() <= from) d = new Date(base.getFullYear(), base.getMonth() + 1, dom, tp.h, tp.m, 0, 0);
      return d.getTime();
    }
    case 'yearly': {
      const month = schedule.month ?? 1;
      const dom = schedule.dayOfMonth ?? 1;
      let d = new Date(base.getFullYear(), month - 1, dom, tp.h, tp.m, 0, 0);
      if (d.getTime() <= from) d = new Date(base.getFullYear() + 1, month - 1, dom, tp.h, tp.m, 0, 0);
      return d.getTime();
    }
  }
  return null;
}

/** 计算任务下一次运行时间：interval_minutes 优先，其次 cron_expr；都没有返回 null */
export function computeNextRun(
  task: { interval_minutes?: number | null; cron_expr?: string | null; schedule_json?: string | null; expire_at?: number | null },
  from = Date.now(),
): number | null {
  let next: number | null = null;
  const schedule = parseSchedule(task.schedule_json);
  if (schedule) {
    next = computeNextFromSchedule(schedule, from);
  } else if (task.interval_minutes && task.interval_minutes > 0) {
    next = from + task.interval_minutes * MINUTE_MS;
  } else if (task.cron_expr && task.cron_expr.trim()) {
    next = nextCronTime(task.cron_expr, from);
  }
  if (next !== null && task.expire_at && next > task.expire_at) return null;
  return next;
}

/** 选默认模型：优先用户自建的默认模型，其次内置默认模型，最后任意启用的 LLM。
 *  只认「可见」的模型与平台 —— 被用户隐藏的模型不该被自动选中。
 *  （chat 分支当前只用默认模型；任务显式绑定模型的能力随已删除的 callModel 死代码一并移除） */
function findDefaultModel(userId: string): any | null {
  return (
    db
      .prepare(

        `SELECT m.id, m.platform_id, m.model_id, p.api_url, p.api_key_enc, p.protocol, p.headers_json, p.pause_min_ms, p.pause_max_ms
         FROM model m JOIN platform p ON p.id = m.platform_id
         WHERE m.user_id = ? AND m.enabled = 1 AND m.type = 'llm' AND m.visible = 1 AND p.llm_enabled = 1
           AND p.id NOT IN (${TOKEN_DEAD_PLATFORM_IDS_SQL})
         ORDER BY ${modelPriorityOrderSql('m')}, CASE
           WHEN m.is_default = 1 AND p.is_builtin = 0 THEN 0
           WHEN m.is_default = 1 THEN 1
           ELSE 2
         END, m.created_at ASC
         LIMIT 1`,
      )
      .get(userId) || null
  );
}

// ★ callModel 已删除（P2 收敛，2026-10-04）：本文件里它**只有定义没有任何调用**
//   （死代码，chat 分支实际走工作流/模型由节点声明的链路）。
//   现存唯一的"DB 行 → 非流式调用"实现在 services/llm-call.ts（chatViaRow，走 LlmClient）。

export interface ScheduledTaskRunResult {
  ok: boolean;
  error?: string;
  conversationId?: string;
}

const INSERT_MESSAGE =
  'INSERT INTO message (id, conversation_id, user_id, role, content, tool_calls_json, tool_call_id, reasoning_content, system_prompt_snapshot, tokens, created_at) VALUES (?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, ?, ?)';

/**
 * 工作流型定时任务的执行分支（task_type='workflow'）。
 *
 * 与 chat 分支的区别：不起 ReAct、不拼 `[定时任务]` 前缀 prompt、不需要「确定模型」
 * （模型由工作流各节点自己声明）。只做三件事：
 *   1) 解析工作流 bundle（agentId 优先，兼容早期把定义存在任务行里的写法）；
 *   2) 校验入参齐全（缺必填直接落一条失败消息，别起一个注定跑出无意义产出的运行）；
 *   3) startWorkflowRun 并**带 delivery** → 跑完自动回写到绑定会话（复用既有反写链路，
 *      重启后也能靠 delivery_json 补投）。
 */
async function runWorkflowScheduledTask(
  task: any,
  convId: string,
  userId: string,
  now: number,
  executionProfile: ExecutionProfile,
): Promise<ScheduledTaskRunResult> {
  const wfAgentId = task.workflow_agent_id || '';
  const inputs: Record<string, unknown> = (() => {
    try { return JSON.parse(task.workflow_inputs_json || '{}'); } catch { return {}; }
  })();

  const bundle = (() => {
    if (wfAgentId) return resolveBundleFromDb(wfAgentId);
    // 兼容：任务行里直接存了完整定义（早期前端写法）
    try {
      const raw = JSON.parse(task.workflow_bundle_json || 'null');
      if (raw?.agent?.workflow) return raw as WorkflowRunBundle;
    } catch { /* 忽略坏数据 */ }
    return null;
  })();

  if (!bundle) {
    const errorMsg = wfAgentId ? `工作流不存在或已被删除：${wfAgentId}` : '未指定工作流（workflow_agent_id 为空）';
    db.prepare(INSERT_MESSAGE).run(uuid(), convId, userId, 'assistant', `[定时任务执行失败] ${errorMsg}`, 0, Date.now());
    return finishTask(task, convId, now, false, errorMsg);
  }

  // 入参预检：缺必填就不要起了 —— 工作流缺参会跑出「看似正常实则无意义」的产出且不报错
  const row = db
    .prepare('SELECT inputs_schema_json, workflow_json FROM agent WHERE id = ?')
    .get(bundle.agent.id) as any;
  const fields = buildWorkflowInputFieldDefs(row || {});
  const missing = fields
    .filter((f) => f.required && (inputs[f.key] === undefined || inputs[f.key] === null || inputs[f.key] === ''))
    .map((f) => f.label || f.key);
  if (missing.length > 0) {
    const errorMsg = `定时任务「${task.name}」缺少必填入参：${missing.join('、')}`;
    db.prepare(INSERT_MESSAGE).run(uuid(), convId, userId, 'assistant', `[定时任务执行失败] ${errorMsg}`, 0, Date.now());
    return finishTask(task, convId, now, false, errorMsg);
  }

  const runId = startWorkflowRun(bundle, inputs, userId, {
    conversationId: convId,
    userId,
    taskId: task.id,
    agentId: bundle.agent.id,
    agentName: bundle.agent.name || bundle.agent.id,
    parentToolCallId: `sched_${task.id}`,
  }, undefined, undefined, convId, executionProfile);

  db.prepare(INSERT_MESSAGE).run(
    uuid(), convId, userId, 'assistant',
    `[定时任务] 已启动工作流「${bundle.agent.name || bundle.agent.id}」（运行 ${runId}），跑完会自动回写结果。`,
    0, Date.now(),
  );
  // 调度状态照常推进：运行本身是异步的，不阻塞调度器
  return finishTask(task, convId, now, true);
}

async function runRunbookScheduledTask(
  task: any,
  convId: string,
  userId: string,
  now: number,
): Promise<ScheduledTaskRunResult> {
  const inputParams: Record<string, string> = (() => {
    try {
      const parsed = JSON.parse(task.runbook_inputs_json || '{}');
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  })();
  const standingApproval = (() => {
    try {
      const parsed = JSON.parse(task.runbook_approval_json || 'null');
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  })();
  try {
    const run = await startScheduledRunbookExecution({
      userId,
      scheduledTaskId: task.id,
      runbookId: String(task.runbook_id || ''),
      runbookVersion: Number(task.runbook_version),
      inputParams,
      standingApproval,
    });
    db.prepare(INSERT_MESSAGE).run(
      uuid(), convId, userId, 'assistant',
      `[定时任务] 已启动 Runbook「${run.runbookName}」v${run.runbookVersion}（运行 ${run.runId}），执行结果会写入 Runbook 历史。`,
      0, Date.now(),
    );
    return finishTask(task, convId, now, true);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    db.prepare(INSERT_MESSAGE).run(
      uuid(), convId, userId, 'assistant',
      `[定时任务执行失败] ${task.name}：${message}`,
      0, Date.now(),
    );
    return finishTask(task, convId, now, false, message);
  }
}

async function runRpaScheduledTask(
  task: any,
  convId: string,
  userId: string,
  now: number,
  executionProfile: ExecutionProfile,
): Promise<ScheduledTaskRunResult> {
  const scriptId = String(task.rpa_script_id || '');
  const version = Number(task.rpa_script_version || 0);
  const input = (() => {
    try {
      const parsed = JSON.parse(task.rpa_inputs_json || '{}');
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  })();
  if (!scriptId || !version) {
    const errorMsg = 'RPA 定时任务缺少脚本或固定版本';
    db.prepare(INSERT_MESSAGE).run(uuid(), convId, userId, 'assistant', `[定时任务执行失败] ${errorMsg}`, 0, Date.now());
    return finishTask(task, convId, now, false, errorMsg);
  }
  const script = getAutomationScript(userId, scriptId, { version });
  if (!script) {
    const errorMsg = `自动化脚本不存在或版本已删除：${scriptId} v${version}`;
    db.prepare(INSERT_MESSAGE).run(uuid(), convId, userId, 'assistant', `[定时任务执行失败] ${errorMsg}`, 0, Date.now());
    return finishTask(task, convId, now, false, errorMsg);
  }
  try {
    const run = startAutomationRun({
      userId,
      scriptId,
      version,
      conversationId: convId,
      triggerType: 'scheduled',
      input,
      allowDraft: false,
      executionProfile,
    });
    db.prepare(INSERT_MESSAGE).run(
      uuid(), convId, userId, 'assistant',
      `[定时任务] 已启动自动化脚本「${script.name}」v${version}（运行 ${run.id}），结果会写入运行记录。`,
      0, Date.now(),
    );
    return finishTask(task, convId, now, true);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    db.prepare(INSERT_MESSAGE).run(uuid(), convId, userId, 'assistant', `[定时任务执行失败] ${message}`, 0, Date.now());
    return finishTask(task, convId, now, false, message);
  }
}

async function runScheduledPrecheck(
  task: any,
  executionProfile: ExecutionProfile = getExecutionProfile(),
): Promise<{
  ran: boolean;
  passed: boolean;
  reason?: string;
}> {
  const command = String(task.precheck_cmd || '').trim();
  if (!command) return { ran: false, passed: true };
  // ★ 后台任务宿主命令守卫（2026-12-27）：破坏性命令、系统版本/探测/进程与服务控制命令一律不执行。
  const blocked = checkBackgroundTaskCommand(command);
  if (blocked) {
    logger.warn(`[scheduled-task] 预检命令被安全守卫拒绝: task=${task.id} why=${blocked.why}`);
    return { ran: true, passed: false, reason: `预检命令被安全守卫拒绝：${blocked.why}` };
  }
  const timeoutMs = Math.max(1_000, Math.min(Number(task.precheck_timeout_ms) || 60_000, 300_000));
  // ★ 每个用户只在自己的沙箱目录里执行（不再采信配置里的服务器任意路径）。
  let cwd = process.cwd();
  try {
    cwd = ensureUserSandboxRoot(String(task.user_id || 'guest'), executionProfile);
  } catch { /* 沙箱目录创建失败时退回进程目录（命令守卫仍生效） */ }
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (key === 'YZ_RUNTIME_TOKEN' || key === 'YZ_LICENSE' || key === 'JWT_SECRET'
        || key === 'DATABASE_URL' || /^YANZHI_/i.test(key)) delete env[key];
  }
  return await new Promise((resolvePrecheck) => {
    let settled = false;
    let output = '';
    const finish = (passed: boolean, reason?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolvePrecheck({ ran: true, passed, reason });
    };
    const child = spawn(command, [], {
      cwd,
      shell: true,
      env,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const capture = (chunk: Buffer) => {
      if (output.length < 32_000) output += chunk.toString('utf8').slice(0, 32_000 - output.length);
    };
    child.stdout?.on('data', capture);
    child.stderr?.on('data', capture);
    const timer = setTimeout(() => {
      try { child.kill('SIGTERM'); } catch { /* ignore */ }
      finish(false, `预检超时（${timeoutMs}ms）`);
    }, timeoutMs);
    child.on('error', (error) => finish(false, `预检启动失败：${error.message}`));
    child.on('close', (code, signal) => {
      if (code === 0) finish(true);
      else finish(false, `预检未通过（exit=${code ?? 'null'}${signal ? ` signal=${signal}` : ''}）${output.trim() ? `：${output.trim().slice(-600)}` : ''}`);
    });
  });
}

/** 执行一次定时任务：复用/创建会话 → 创建后端任务走 ReAct 循环 → 更新调度状态 */
export async function runScheduledTask(
  task: any,
  requestedProfile?: ExecutionProfile,
  opts: { bypassPrecheck?: boolean } = {},
): Promise<ScheduledTaskRunResult> {
  const now = Date.now();
  const userId = task.user_id;
  const executionProfile = effectiveTaskExecutionProfile(task, requestedProfile);
  if (!opts.bypassPrecheck) {
    const precheck = await runScheduledPrecheck(task, executionProfile);
    if (precheck.ran && !precheck.passed) {
      logger.info(`[scheduled-task] 任务「${task.name}」被预检跳过：${precheck.reason || '未通过'}`);
      return finishTask(task, '', now, true, precheck.reason, 'skipped_precheck');
    }
  }

  if (task.task_type === 'agent_job') {
    return runAgentJobScheduledTask(task, now, executionProfile);
  }

  // 1. 会话：优先复用绑定的会话；绑定会话已被删则新建
  let convId: string | null = task.conversation_id || null;
  if (convId) {
    const conv = db.prepare('SELECT id FROM conversation WHERE id = ? AND user_id = ?').get(convId, userId);
    if (!conv) convId = null;
  }
  if (!convId) {
    convId = uuid();
    db.prepare(
      "INSERT INTO conversation (id, user_id, title, agent_id, platform_id, model_id, space_id, mcp_servers_json, skill_ids_json, pinned, execution_profile, scheduled_task_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, '[]', '[]', 0, ?, ?, ?, ?)",
    ).run(
      convId, userId, `定时任务：${task.name}`,
      task.agent_id || null, task.platform_id || null, task.model_id || null, task.space_id || null,
      executionProfile, task.id, now, now,
    );
    db.prepare('UPDATE scheduled_task SET conversation_id = ?, updated_at = ? WHERE id = ?').run(convId, now, task.id);
  }

  // 1b. 工作流型任务：不进 ReAct 循环，直接起 DAG。
  //     必须放在「确定模型 / 构建提示词」之前 —— 工作流自己决定每个节点用哪个模型，
  //     走 chat 那套会白算一遍模型、还会把 `[定时任务] xxx` 拼进 prompt（工作流不读 prompt）。
  if (task.task_type === 'workflow') {
    return runWorkflowScheduledTask(task, convId, userId, now, executionProfile);
  }
  if (task.task_type === 'runbook') {
    return runRunbookScheduledTask(task, convId, userId, now);
  }
  if (task.task_type === 'rpa_script') {
    return runRpaScheduledTask(task, convId, userId, now, executionProfile);
  }

  // 2. 确定模型：优先 task 指定，其次 agent 默认，最后任意启用 LLM
  let platformId = task.platform_id || null;
  let modelId = task.model_id || null;
  if ((!platformId || !modelId) && task.agent_id) {
    const agent = db.prepare('SELECT platform_id, model_id FROM agent WHERE id = ? AND user_id = ?').get(task.agent_id, userId) as any;
    if (agent) {
      platformId = platformId || agent.platform_id;
      modelId = modelId || agent.model_id;
      // model-candidate-pools：任务/智能体都没绑单模型时，用该智能体的 llm 候选池首选
      // （与会话主任务、子智能体委派同口径，池才不会"存了不用"）
      if (!modelId) {
        const poolFirst = resolveFirstModel(db, { userId, agentId: agent.id }, 'llm');
        if (poolFirst) { platformId = poolFirst.platformId; modelId = poolFirst.model.id; }
      }
    }
  }
  if (!platformId || !modelId) {
    const fallback = findDefaultModel(userId);
    if (fallback) {
      platformId = fallback.platform_id;
      modelId = fallback.id;
    }
  }
  if (!platformId || !modelId) {
    const errorMsg = '未找到可用的模型，请先在「设置 → 模型平台」配置并启用模型';
    db.prepare(INSERT_MESSAGE).run(uuid(), convId, userId, 'assistant', `[定时任务执行失败] ${errorMsg}`, 0, Date.now());
    return finishTask(task, convId, now, false, errorMsg);
  }

  // 3. 后端构建系统提示词 + 工具 schema（排除 UI 工具，页面没开也能跑）
  // ★ 2026-10-12：必须带 conversationId —— buildSystemPromptForBackend 的工作目录取值链
  //   现含「会话绑定空间」一级（与 createTask 同源）；不传会话退化为全局目录，
  //   定时任务会在错的目录里解析相对路径（串工作目录）。
  const systemPrompt = buildSystemPromptForBackend(task.agent_id || null, userId, undefined, {
    conversationId: convId,
  });
  const tools = buildToolsForBackend(task.agent_id || null, userId);
  const modelParams = loadAgentModelParams(task.agent_id || null, userId);

  // 4. 创建后端任务 —— ReAct 循环独立运行，消息持久化到 DB
  const userContent = `[定时任务] ${task.name}\n${task.prompt || ''}`.trim();
  try {
    createTask({
      conversationId: convId,
      userId,
      platformId,
      modelId,
      userContent,
      systemPrompt,
      tools,
      options: {
        temperature: modelParams.temperature,
        maxTokens: modelParams.maxTokens,
        topP: modelParams.topP,
        reasoningEffort: modelParams.reasoningEffort,
      },
      maxSteps: modelParams.maxReActSteps || 500,
      executionProfile,
    });
    return finishTask(task, convId, now, true);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    logger.error(`[scheduled-task] 任务「${task.name}」创建失败: ${msg}`);
    db.prepare(INSERT_MESSAGE).run(uuid(), convId, userId, 'assistant', `[定时任务执行失败] ${msg}`, 0, Date.now());
    return finishTask(task, convId, now, false, msg);
  }
}

/** 更新任务调度状态（last_run_at, next_run_at, conversation updated_at） */
function finishTask(
  task: any,
  convId: string,
  now: number,
  ok: boolean,
  error?: string,
  lastResult?: string,
): ScheduledTaskRunResult {
  if (convId) db.prepare('UPDATE conversation SET updated_at = ? WHERE id = ?').run(Date.now(), convId);
  const schedule = parseSchedule(task.schedule_json);
  const isOnce = schedule?.mode === 'cycle' && schedule?.type === 'once';
  const stillEnabled = task.enabled && !isOnce;
  const next = stillEnabled ? computeNextRun(task, now) : null;
  db.prepare(
    `UPDATE scheduled_task
        SET last_run_at = ?, next_run_at = ?, enabled = ?, last_result = ?, last_error = ?, updated_at = ?
      WHERE id = ?`,
  ).run(
    now, next, stillEnabled ? 1 : 0,
    String(lastResult || (ok ? 'executed' : 'failed')).slice(0, 80),
    error ? String(error).slice(0, 4000) : null,
    now, task.id,
  );
  return { ok, error, conversationId: convId };
}

/** 定时/Webhook 类 AI 工作单：不创建空对话，直接进入 TeamHub 的 AI 执行队列。 */
async function runAgentJobScheduledTask(
  task: any,
  now: number,
  executionProfile: ExecutionProfile,
): Promise<ScheduledTaskRunResult> {
  const userId = String(task.user_id || '');
  const agentId = String(task.agent_id || '').trim();
  if (!agentId) {
    return finishTask(task, '', now, false, 'AI 工作单定时任务缺少 agent_id');
  }
  const workspaceId = String(task.workspace_id || '').trim() || null;
  if (workspaceId && !scheduledWorkspaceAvailable(userId, workspaceId)) {
    return finishTask(task, '', now, false, '执行者已无权使用该企业空间，已阻止本次调度');
  }
  const config = (() => {
    try {
      const parsed = JSON.parse(task.agent_job_config_json || '{}');
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
    } catch {
      return {};
    }
  })();
  const policy = ['skip', 'queue', 'replace'].includes(String(config.concurrencyPolicy || ''))
    ? String(config.concurrencyPolicy)
    : 'skip';
  const active = db.prepare(
    `SELECT id FROM agent_job
      WHERE user_id = ? AND source_kind = 'scheduled_task' AND source_id = ?
        AND status IN ('queued', 'running', 'awaiting_review')
      ORDER BY created_at DESC`,
  ).all(userId, task.id) as Array<{ id: string }>;
  if (policy === 'skip' && active.length) {
    return finishTask(task, '', now, true);
  }
  if (policy === 'replace') {
    for (const job of active) {
      try { cancelAgentJob(userId, job.id); } catch { /* ignore */ }
    }
  }
  try {
    const jobConfig: Record<string, unknown> = { ...config };
    delete jobConfig.workspaceId;
    const created = createAgentJob(userId, {
      ...jobConfig,
      title: String(config.title || `[定时] ${task.name}`).trim(),
      instruction: String(task.prompt || `执行定时 AI 工作单：${task.name}`).trim(),
      acceptance: Array.isArray(config.acceptance) ? config.acceptance : [],
      agentId,
      workspaceId,
      spaceId: task.space_id || config.spaceId || null,
      sourceKind: 'scheduled_task',
      sourceId: task.id,
      idempotencyKey: `scheduled:${task.id}:${now}`,
      executionProfile,
    });
    return finishTask(task, '', now, true, undefined);
  } catch (error) {
    return finishTask(task, '', now, false, error instanceof Error ? error.message : String(error));
  }
}

function scheduledWorkspaceAvailable(userId: string, workspaceId: string): boolean {
  try {
    const workspace = db.prepare(
      'SELECT status FROM enterprise_workspace WHERE id = ?',
    ).get(workspaceId) as { status?: string | null } | undefined;
    if (!workspace || workspace.status !== 'active') return false;
    if (userIsSuperAdmin(userId)) return true;
    return !!db.prepare(
      "SELECT 1 FROM enterprise_member WHERE tenant_id = ? AND user_id = ? AND status = 'active'",
    ).get(workspaceId, userId);
  } catch {
    return false;
  }
}

// ===== 60s 轮询调度器（按需启停：仅当存在启用中的任务时才轮询） =====
let schedulerTimer: NodeJS.Timeout | null = null;
let startupTimer: NodeJS.Timeout | null = null;
let coordinatorTimer: NodeJS.Timeout | null = null;
let isSchedulerLeader = false;
let ticking = false;
const schedulerOwner = getLeaseOwner();

async function tick() {
  if (ticking) return; // 上一轮未跑完时跳过，避免重叠
  if (!isSchedulerLeader) return;
  if (!acquireClusterLease(
    db,
    SCHEDULER_LEASE_NAME,
    schedulerOwner,
    Date.now(),
    SCHEDULER_LEASE_TTL_MS,
  )) {
    isSchedulerLeader = false;
    stopSchedulerTimer('[scheduled-task] 调度租约已失效，停止本机调度');
    return;
  }
  ticking = true;
  try {
    const now = Date.now();
    const expired = db
      .prepare('SELECT id FROM scheduled_task WHERE enabled = 1 AND expire_at IS NOT NULL AND expire_at <= ?')
      .all(now) as any[];
    for (const t of expired) {
      db.prepare('UPDATE scheduled_task SET enabled = 0, next_run_at = NULL, updated_at = ? WHERE id = ?').run(now, t.id);
    }
    const due = db
      .prepare('SELECT * FROM scheduled_task WHERE enabled = 1 AND next_run_at IS NOT NULL AND next_run_at <= ?')
      .all(now) as any[];
    for (const task of due) {
      try {
        const r = await runScheduledTask(task);
        if (r.ok) logger.info(`[scheduled-task] 任务「${task.name}」已执行`);
      } catch (e) {
        logger.error(`[scheduled-task] 任务「${task.name}」执行异常: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    // 目标网页变化监控（2026-12-27）：与定时任务共用同一调度租约与 60s 轮询。
    try {
      const checked = await tickWebWatches(now);
      if (checked) logger.info(`[web-watch] 已检查 ${checked} 个网页监控`);
    } catch (e) {
      logger.warn(`[web-watch] 检查异常: ${e instanceof Error ? e.message : String(e)}`);
    }
  } finally {
    ticking = false;
  }
}

function hasEnabledTask(): boolean {
  try {
    const row = db.prepare('SELECT COUNT(*) AS c FROM scheduled_task WHERE enabled = 1').get() as any;
    if (row && row.c > 0) return true;
    const watch = db.prepare('SELECT COUNT(*) AS c FROM web_watch WHERE enabled = 1').get() as any;
    return !!(watch && watch.c > 0);
  } catch {
    return false;
  }
}

function startSchedulerTimer() {
  if (!isSchedulerLeader || schedulerTimer) return;
  schedulerTimer = setInterval(() => { tick().catch(() => {}); }, MINUTE_MS);
  // 启动 15s 后先跑一轮，补上停机期间到期的任务
  startupTimer = setTimeout(() => { tick().catch(() => {}); }, 15_000);
  schedulerTimer.unref?.();
  startupTimer.unref?.();
  logger.info(`[scheduled-task] 本节点成为调度主节点 owner=${schedulerOwner}（每 60s 轮询）`);
}

function stopSchedulerTimer(logMessage?: string | null) {
  if (schedulerTimer) { clearInterval(schedulerTimer); schedulerTimer = null; }
  if (startupTimer) { clearTimeout(startupTimer); startupTimer = null; }
  if (logMessage) logger.info(logMessage);
}

function reconcileSchedulerLeadership() {
  const now = Date.now();
  const acquired = acquireClusterLease(
    db,
    SCHEDULER_LEASE_NAME,
    schedulerOwner,
    now,
    SCHEDULER_LEASE_TTL_MS,
  );
  if (acquired) {
    if (!isSchedulerLeader) {
      isSchedulerLeader = true;
      logger.info(`[scheduled-task] 已取得调度租约 owner=${schedulerOwner}`);
    }
    if (hasEnabledTask()) startSchedulerTimer();
    else stopSchedulerTimer();
    return;
  }
  if (isSchedulerLeader) {
    isSchedulerLeader = false;
    stopSchedulerTimer('[scheduled-task] 调度租约已转移，停止本机调度');
  }
}

function ensureCoordinatorTimer() {
  if (coordinatorTimer) return;
  coordinatorTimer = setInterval(reconcileSchedulerLeadership, SCHEDULER_ELECTION_MS);
  coordinatorTimer.unref?.();
  process.once('exit', releaseScheduledTaskLeadership);
}

/** 按需启停：仅当存在启用中的任务时才运行轮询，全部停用/删除时停止，避免空轮询 */
export function refreshScheduledTaskScheduler() {
  ensureCoordinatorTimer();
  reconcileSchedulerLeadership();
}

/** 兼容旧入口：启动时按需启停调度器 */
export function startScheduledTaskScheduler() {
  refreshScheduledTaskScheduler();
}

/** 进程退出时主动让出租约，其他节点可在下一次竞选时立即接管。 */
export function releaseScheduledTaskLeadership() {
  stopSchedulerTimer();
  releaseClusterLease(db, SCHEDULER_LEASE_NAME, schedulerOwner);
  isSchedulerLeader = false;
}
