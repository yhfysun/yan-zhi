/**
 * Live 评测驱动（评测体系 P0-2 · 2026-12-12）
 *
 * ★ 作用：真实驱动一个智能体跑完用例的 `task`，采集工具事件流 → buildTrajectory →
 *   交给 runner 判定。这就是交接说明里 P0-2「live harness」的服务端实现入口。
 *
 * ★ 为什么走 HTTP + SSE 而不是 import createTask 直接跑：
 *   - 产品里浏览器类工具由 core 经 `http://127.0.0.1:PORT/api/browser/*` 落到服务端
 *     Playwright（见 packages/core/.../browser），且 browser_* 仅对 pageAgent 放行；
 *     只有「服务端在跑」时这条链才通。直接 in-process 起 createTask 拿不到真浏览器执行。
 *   - 走公开 API 也让评测与真实用户路径**同源**（同一 createTask、同一闸门、同一落库），
 *     测到的就是线上行为，不是测试特供桩。
 *
 * ★ 关键红线：评测会往账号里写真实会话/消息、并消耗上游 LLM 配额（与后台抽取共用配额、
 *   见 llm-task-manager hasActiveUserTasks 注释）。因此**默认拒绝**在共享/生产实例上开跑，
 *   必须显式 YZ_EVAL_CONFIRM=1 才放行 —— 避免在多智能体共用的本机后端上误污染数据、抢配额。
 *
 * 环境变量：
 *   YZ_EVAL_BASE       服务端基址，默认 http://127.0.0.1:3001
 *   YZ_EVAL_TOKEN      Bearer JWT（多用户鉴权）。缺省时仅回环下按 guest 兜底，
 *                      但 guest 通常没有可用平台/模型 → 实跑一般要带 token。
 *   YZ_EVAL_PLATFORM   platformId（必填，账号下已配置且上游可达的模型平台）
 *   YZ_EVAL_MODEL      modelId（必填）
 *   YZ_EVAL_AGENT      agentId（可选；浏览器类用例需 pageAgent，如 a_builtin_page_agent）
 *   YZ_EVAL_CONFIRM    =1 才允许真实开跑（污染数据 + 耗配额的显式授权）
 *   YZ_EVAL_PER_TASK_TIMEOUT_MS  单用例墙钟上限，默认 240000
 *   YZ_EVAL_PERMISSION  readonly|default|full|all，默认 full（readonly 会让写/执行工具弹授权卡→假阴性）
 *   YZ_EVAL_WORKSPACE   浏览器/写类用例的可写工作目录（沙箱）
 *   YZ_EVAL_BROWSER     =headless → 浏览器用例走「无桌面桥专用实例 + 终态后补放采集」通道
 *   YZ_EVAL_FIXTURE_BASE 本地 fixture 站基址（如 http://127.0.0.1:4173），据 requires 的 fixture:slug 注入 URL
 *   YZ_EVAL_PAGE_AGENT  浏览器用例使用的 pageAgent id，默认 a_builtin_page_agent（browser_* 仅对它放行）
 */

import { buildTrajectory, mapTaskStatus, type HarnessToolEvent } from './trajectory-collector.js';
import type { EvalCase, Trajectory } from './types.js';

export interface LiveConfig {
  base: string;
  token?: string;
  platformId: string;
  modelId: string;
  agentId?: string;
  workspaceDir?: string;
  permissionMode: 'readonly' | 'default' | 'full' | 'all';
  confirm: boolean;
  perTaskTimeoutMs: number;
  /** headless 浏览器评测：跑在无桌面桥的专用实例上；运行期不订阅 SSE → 服务端 Playwright 离线执行 */
  browserHeadless?: boolean;
  /** 浏览器用例的本地 fixture 站基址（如 http://127.0.0.1:4173）；据此把 URL 注入用例 */
  fixtureBase?: string;
  /** 浏览器类用例使用的 pageAgent id（browser_* 仅对 pageAgent 放行） */
  pageAgentId?: string;
}

export function readLiveConfigFromEnv(env: NodeJS.ProcessEnv = process.env): LiveConfig | { error: string } {
  const platformId = (env.YZ_EVAL_PLATFORM || '').trim();
  const modelId = (env.YZ_EVAL_MODEL || '').trim();
  if (!platformId || !modelId) {
    return { error: '缺少 YZ_EVAL_PLATFORM / YZ_EVAL_MODEL —— live 评测要真实模型必须指向账号下已配置且上游可达的平台/模型。' };
  }
  return {
    base: (env.YZ_EVAL_BASE || 'http://127.0.0.1:3001').replace(/\/$/, ''),
    token: (env.YZ_EVAL_TOKEN || '').trim() || undefined,
    platformId,
    modelId,
    agentId: (env.YZ_EVAL_AGENT || '').trim() || undefined,
    workspaceDir: (env.YZ_EVAL_WORKSPACE || '').trim() || undefined,
    permissionMode: ((env.YZ_EVAL_PERMISSION || '').trim() as LiveConfig['permissionMode']) || 'full',
    confirm: env.YZ_EVAL_CONFIRM === '1',
    perTaskTimeoutMs: Number(env.YZ_EVAL_PER_TASK_TIMEOUT_MS || 240_000) || 240_000,
    browserHeadless: (env.YZ_EVAL_BROWSER || '').trim() === 'headless',
    fixtureBase: (env.YZ_EVAL_FIXTURE_BASE || '').trim().replace(/\/$/, '') || undefined,
    pageAgentId: (env.YZ_EVAL_PAGE_AGENT || '').trim() || 'a_builtin_page_agent',
  };
}

async function api(cfg: LiveConfig, path: string, init: RequestInit = {}): Promise<any> {
  const headers: Record<string, string> = { 'content-type': 'application/json', ...(init.headers as Record<string, string> || {}) };
  if (cfg.token) headers.authorization = `Bearer ${cfg.token}`;
  const res = await fetch(cfg.base + path, { ...init, headers });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`${init.method || 'GET'} ${path} → HTTP ${res.status} ${body.slice(0, 200)}`);
  }
  return res.json();
}

type PlanTimes = { startedAt?: number; finishedAt?: number; stepSum?: number; verifyCount?: number; verifyExecuted?: boolean; verifyFailed?: boolean };

/** 从一条 plan:updated 事件里累计计划耗时 / 验收 meta（live 与 headless 共用同一口径）。 */
function accumulatePlan(planTimes: PlanTimes, ev: any): void {
  const p = ev?.plan;
  if (!p) return;
  planTimes.startedAt = p.startedAt;
  planTimes.finishedAt = p.finishedAt;
  planTimes.stepSum = Array.isArray(p.steps) ? p.steps.reduce((a: number, s: any) => a + Math.max(0, (s.finishedAt || 0) - (s.startedAt || 0)), 0) : undefined;
  const list = Array.isArray(p.items) ? p.items : Array.isArray(p.steps) ? p.steps : [];
  planTimes.verifyCount = list.reduce((a: number, it: any) => {
    const v = it.verify ?? it.verify_json;
    if (Array.isArray(v)) return a + v.length;
    if (typeof v === 'string') { try { return a + (JSON.parse(v || '[]').length || 0); } catch { return a; } }
    return a;
  }, 0);
  const anyFailed = list.some((it: any) => /fail|error/i.test(String(it.status || '')));
  if ((planTimes.verifyCount || 0) > 0 && !anyFailed) planTimes.verifyExecuted = true;
  if (anyFailed) planTimes.verifyFailed = true;
}

/** 把一条 SSE 帧转成采集事件流需要的最小单元（tool:start/result），ts 优先取服务端 emitNow 戳。 */
function toHarnessEvent(ev: any): HarnessToolEvent | null {
  const evTs = typeof ev.ts === 'number' ? ev.ts : Date.now();
  if (ev.type === 'tool:start') return { type: 'tool:start', toolName: ev.toolName, args: ev.args, subAgentId: ev.subAgentId, ts: evTs };
  if (ev.type === 'tool:result') return { type: 'tool:result', toolName: ev.toolName, result: ev.result, subAgentId: ev.subAgentId, ts: evTs };
  return null;
}

/**
 * 终态后一次性补放该任务的全部历史事件（用于 headless：运行期不订阅 → 服务端离线 Playwright 执行）。
 * 任务已结束，此刻订阅不会再触发新的浏览器委托；读到 task 终态帧或流空闲即收。
 */
async function harvestStreamAfterDone(cfg: LiveConfig, taskId: string, idleMs = 4000, hardMs = 15000): Promise<{ events: HarnessToolEvent[]; sawPlan: boolean; planTimes: PlanTimes; finalReport?: string; finalStatus: Trajectory['finalStatus'] }> {
  const events: HarnessToolEvent[] = [];
  const planTimes: PlanTimes = {};
  let sawPlan = false;
  let finalReport: string | undefined;
  let finalStatus: Trajectory['finalStatus'] = 'completed';
  const ac = new AbortController();
  const hard = setTimeout(() => ac.abort(), hardMs);
  try {
    const res = await fetch(`${cfg.base}/api/llm/tasks/${taskId}/stream?since=0`, { headers: cfg.token ? { authorization: `Bearer ${cfg.token}` } : {}, signal: ac.signal });
    if (!res.body) return { events, sawPlan, planTimes, finalReport, finalStatus };
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    let idle: ReturnType<typeof setTimeout> | undefined;
    const armIdle = () => { if (idle) clearTimeout(idle); idle = setTimeout(() => ac.abort(), idleMs); };
    armIdle();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      armIdle();
      let nl: number;
      while ((nl = buf.indexOf('\n\n')) >= 0) {
        const frame = buf.slice(0, nl); buf = buf.slice(nl + 2);
        const line = frame.split('\n').find((l) => l.startsWith('data:'));
        if (!line) continue;
        let ev: any; try { ev = JSON.parse(line.slice(5).trim()); } catch { continue; }
        const he = toHarnessEvent(ev);
        if (he) events.push(he);
        else if (ev.type === 'plan:updated') { sawPlan = true; accumulatePlan(planTimes, ev); }
        else if ((ev.type === 'message:added' || ev.type === 'message:updated') && ev.message?.role === 'assistant' && typeof ev.message.content === 'string' && ev.message.content.trim()) finalReport = ev.message.content;
        else if (ev.type === 'task:completed') finalStatus = 'completed';
        else if (ev.type === 'task:aborted') finalStatus = 'aborted';
        else if (ev.type === 'task:error') finalStatus = 'error';
        else if (ev.type === 'task:force_stopped') finalStatus = 'force_stopped';
      }
    }
  } catch { /* abort/EOF 都无所谓，已采到的事件保留 */ } finally { clearTimeout(hard); ac.abort(); }
  return { events, sawPlan, planTimes, finalReport, finalStatus };
}

type Readback = { liveSpanMs?: number; toolMsgCount?: number; persistedPlan: { planTotalMs?: number; planStepSumMs?: number; hasEvidence?: boolean; verifyCount?: number } };

/**
 * 跑完回读该会话，取**权威**观测（live 与 headless 共用同一口径）：
 *   ① liveSpanMs：会话消息 created_at 首末差（服务端落库时钟）= 真实任务墙钟跨度；
 *   ② 计划真值 startedAt/finishedAt/evidence/verify_json 只在 conversation.task_plan_json（SSE 投影不含），
 *      E1 的「总耗时=步骤之和」、E3 的「结构化验收条数」都必须以此为准，否则永远拿不到观测（假红）。
 */
async function readbackConversationMeta(cfg: LiveConfig, conversationId: string): Promise<Readback> {
  const out: Readback = { persistedPlan: {} };
  try {
    const [msgs, convDetail] = await Promise.all([
      api(cfg, `/api/conversations/${conversationId}/messages`),
      api(cfg, `/api/conversations/${conversationId}`).catch(() => null),
    ]);
    const rows = Array.isArray(msgs?.data) ? msgs.data : [];
    const stamps = rows.map((m: any) => Number(m?.created_at)).filter((n: number) => Number.isFinite(n));
    if (stamps.length >= 2) out.liveSpanMs = Math.max(...stamps) - Math.min(...stamps);
    out.toolMsgCount = rows.filter((m: any) => m?.role === 'tool').length;
    const rawPlan = convDetail?.data?.task_plan_json || convDetail?.task_plan_json;
    if (typeof rawPlan === 'string' && rawPlan.trim()) {
      const p = JSON.parse(rawPlan);
      const steps = Array.isArray(p?.steps) ? p.steps : [];
      const starts = steps.map((s: any) => Number(s.startedAt)).filter((n: number) => Number.isFinite(n));
      const ends = steps.map((s: any) => Number(s.finishedAt || s.startedAt)).filter((n: number) => Number.isFinite(n));
      if (starts.length && ends.length) {
        out.persistedPlan.planTotalMs = Math.max(...ends) - Math.min(...starts);
        out.persistedPlan.planStepSumMs = steps.reduce((a: number, s: any) =>
          a + Math.max(0, (Number(s.finishedAt) || 0) - (Number(s.startedAt) || 0)), 0);
      }
      out.persistedPlan.hasEvidence = steps.some((s: any) => Array.isArray(s.evidence) && s.evidence.length > 0);
      out.persistedPlan.verifyCount = steps.reduce((a: number, s: any) => {
        const v = s.verify ?? s.verify_json;
        if (Array.isArray(v)) return a + v.length;
        if (typeof v === 'string') { try { return a + (JSON.parse(v || '[]').length || 0); } catch { return a; } }
        return a;
      }, 0);
    }
  } catch { /* 回读失败不影响判定，仅缺 liveSpanMs / 计划真值 */ }
  return out;
}

interface FinalizeArgs {
  finalStatus: Trajectory['finalStatus'];
  finalReport?: string;
  taskId: string;
  conversationId: string;
  streamOpenAt?: number;
  sawPlan: boolean;
  planTimes: PlanTimes;
  rb: Readback;
  browserHeadless?: boolean;
}

/** 统一装配 Trajectory（live / headless 共用）：优先持久化计划真值，缺省回退 SSE 估算。 */
function finalizeLiveTrajectory(c: EvalCase, events: HarnessToolEvent[], a: FinalizeArgs): Trajectory {
  const { persistedPlan } = a.rb;
  const traj = buildTrajectory(c.id, events, {
    finalStatus: a.finalStatus,
    finalReport: a.finalReport,
    extraMeta: {
      evalDriven: true,
      taskId: a.taskId,
      conversationId: a.conversationId,
      ...(a.streamOpenAt != null ? { streamOpenAt: a.streamOpenAt } : {}),
      ...(a.browserHeadless ? { browserHeadless: true } : {}),
      ...(a.rb.liveSpanMs != null ? { liveSpanMs: a.rb.liveSpanMs } : {}),
      ...(a.rb.toolMsgCount != null ? { toolMsgCount: a.rb.toolMsgCount } : {}),
      ...(persistedPlan.planTotalMs != null
        ? { planTotalMs: persistedPlan.planTotalMs, planStepSumMs: persistedPlan.planStepSumMs }
        : a.sawPlan ? { planTotalMs: (a.planTimes.finishedAt || 0) - (a.planTimes.startedAt || 0), planStepSumMs: a.planTimes.stepSum } : {}),
      ...(persistedPlan.verifyCount != null ? { verifyJsonCount: persistedPlan.verifyCount } : a.planTimes.verifyCount != null ? { verifyJsonCount: a.planTimes.verifyCount } : {}),
      ...(persistedPlan.hasEvidence ? { planHasEvidence: true } : {}),
      ...(a.planTimes.verifyExecuted ? { verifyExecuted: true } : {}),
      ...(a.planTimes.verifyFailed ? { verifyFailed: true } : {}),
    },
  });
  if (a.finalStatus === 'force_stopped' && traj.forceStopCount === 0) traj.forceStopCount = 1;
  return traj;
}

/** 浏览器用例 → 从 requires 里的 `fixture:<slug>` 推出本地 fixture 路径；注入到任务文本。 */
function fixtureUrlFor(c: EvalCase, base: string): string | undefined {
  const slug = (c.requires || []).map(String).find((r) => r.startsWith('fixture:'))?.slice('fixture:'.length);
  if (!slug) return undefined;
  const map: Record<string, string> = {
    'maxlength-input': '/maxlength', 'slow-page': '/slow', 'rerender-list': '/rerender',
    'react-controlled': '/react-controlled', 'cascading-form': '/cascading',
    'upload-page': '/upload', 'api-endpoint-site': '/api-site',
  };
  const path = map[slug];
  return path ? base + path : undefined;
}

/** 跑一个会话级任务并采集轨迹（HTTP createTask + SSE）。返回注入 runner 的 Trajectory。 */
export async function runLiveCase(cfg: LiveConfig, c: EvalCase): Promise<Trajectory> {
  // ★ 浏览器用例 + headless 模式 → 走「运行期不订阅」通道，让服务端离线 Playwright 执行（不劫持桌面）。
  if (cfg.browserHeadless && needsBrowser(c)) return runLiveCaseHeadlessBrowser(cfg, c);
  const conv = await api(cfg, '/api/conversations', {
    method: 'POST',
    body: JSON.stringify({ title: `[eval ${c.id}] ${c.title}`.slice(0, 60) }),
  });
  const conversationId = conv?.data?.id || conv?.id;
  if (!conversationId) throw new Error('创建会话失败：响应无 id');

  const created = await api(cfg, '/api/llm/tasks', {
    method: 'POST',
    body: JSON.stringify({
      conversationId,
      platformId: cfg.platformId,
      modelId: cfg.modelId,
      agentId: needsBrowser(c) ? c.agentHint || cfg.agentId : cfg.agentId,
      userContent: c.task || c.title,
      modeFlags: { plan: /计划|verify|验收|分解/.test(c.title) },
      // ★★ headless eval 必须非 readonly：产品里「需授权」的写/执行类工具**仅在 readonly 模式**
      //   走「弹授权卡等人工点」分支（见 llm-task-manager checkToolPermission 的 needsAuthorization
      //   && mode==='readonly'）。实测 readonly 会话下 file_write/cmd_exec 全部秒回「前端不可达，
      //   未执行」→ 轨迹步数虚高、wallMs≈0、探针空过。传 permissionMode 让工具真执行。
      permissionMode: cfg.permissionMode,
      // ★ 同时给可写工作目录 + 关越界询问：把写/执行限制在 temp 沙箱，不碰用户仓库。
      ...(cfg.workspaceDir ? { workspaceDir: cfg.workspaceDir, pathGuard: 'off' } : {}),
    }),
  });
  const taskId = created?.data?.taskId;
  if (!taskId) throw new Error('创建任务失败：响应无 taskId');

  // 订阅 SSE 直到终态（或超时）。逐帧解析 `data: {json}`。
  const events: HarnessToolEvent[] = [];
  let finalStatus: Trajectory['finalStatus'] = 'completed';
  let finalReport: string | undefined;
  let sawPlan = false;
  let done = false; // 是否观测到终态事件（须在 try 外，供 catch/finally 使用）
  const planTimes: PlanTimes = {};

  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), cfg.perTaskTimeoutMs);
  const streamOpenAt = Date.now();
  try {
    const res = await fetch(`${cfg.base}/api/llm/tasks/${taskId}/stream?since=0`, {
      headers: cfg.token ? { authorization: `Bearer ${cfg.token}` } : {},
      signal: ac.signal,
    });
    if (!res.body) throw new Error('SSE 无响应体');
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    while (!done) {
      const { value, done: rdone } = await reader.read();
      if (rdone) break;
      buf += dec.decode(value, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf('\n\n')) >= 0) {
        const frame = buf.slice(0, nl);
        buf = buf.slice(nl + 2);
        const line = frame.split('\n').find((l) => l.startsWith('data:'));
        if (!line) continue;
        let ev: any;
        try { ev = JSON.parse(line.slice(5).trim()); } catch { continue; }
        const he = toHarnessEvent(ev);
        if (he) events.push(he);
        else if (ev.type === 'plan:updated') { sawPlan = true; accumulatePlan(planTimes, ev); }
        else if ((ev.type === 'message:added' || ev.type === 'message:updated') && ev.message?.role === 'assistant' && typeof ev.message.content === 'string' && ev.message.content.trim()) finalReport = ev.message.content;
        else if (ev.type === 'task:completed') { finalStatus = 'completed'; done = true; }
        else if (ev.type === 'task:aborted') { finalStatus = 'aborted'; done = true; }
        else if (ev.type === 'task:error') { finalStatus = 'error'; done = true; }
        else if (ev.type === 'task:force_stopped') { finalStatus = 'force_stopped'; done = true; }
      }
    }
  } catch (e) {
    // ★ 超时 abort（或读流异常）不得丢弃已采集的事件：保留 partial 轨迹，否则会把"跑得慢"
    //   误报成"没跑"（这正是首轮 E 组 0 步的根因）。非终态 → 标 timeout，让探针据实判定。
    if (!done) finalStatus = 'timeout';
  } finally {
    clearTimeout(timer);
    ac.abort();
  }

  // ── 真实墙钟补采（live 计时增强 · 2026-12-12）──
  // ★ 计时来源（两处互补）：
  //   ① per-tool durationMs —— 现优先取**服务端 emitNow 盖的事件 ts**（本次新增，见 llm-task-manager
  //      emitNow 的 `event.ts` 戳）。这样即使 `since=0` 一次性补放历史帧，每帧仍带原始发出时刻。
  //      ⚠️ 该戳在**服务端重启后**才生效；跑在未重启的旧实例上时后端无 ev.ts，采集端退回本地
  //      Date.now()（因我们是在任务运行中订阅，到达时刻≈真实时刻，多数场景仍准）。
  //   ② wallMs 语义 = 「工具执行耗时之和」（metrics 计算），非任务墙钟跨度。
  // ★ 整段真实跨度另以 liveSpanMs 独立上报：跑完回读该会话消息 created_at（服务端落库时钟）首末差。
  // 跑完回读会话，取权威计划真值 / 真实墙钟（live 与 headless 共用同一 readbackConversationMeta）。
  const rb = await readbackConversationMeta(cfg, conversationId);
  return finalizeLiveTrajectory(c, events, { finalStatus, finalReport, taskId, conversationId, streamOpenAt, sawPlan, planTimes, rb });
}

/**
 * headless 浏览器评测通道（评测体系 P0-2 · 2026-12-12）
 *
 * ★ 为什么必须「运行期不订阅」：`llm-task-manager.ts:6906-6909` —— isBrowser 工具的执行去向按
 *   `task.subscribers.size` 分流：**有订阅者→委托前端/桌面桥**（会劫持用户实时浏览器），
 *   **无订阅者→服务端离线 Playwright**（`packages/core/.../browser/index.ts` POST 本机 /api/browser）。
 *   所以浏览器用例跑在**无桌面桥的专用实例**上、且采集**只在终态后补放**，才能既驱动真 pageAgent
 *   真 Playwright、又零劫持。普通 live 模式（订阅式）仍用于非浏览器组。
 */
export async function runLiveCaseHeadlessBrowser(cfg: LiveConfig, c: EvalCase): Promise<Trajectory> {
  const conv = await api(cfg, '/api/conversations', {
    method: 'POST',
    body: JSON.stringify({ title: `[eval ${c.id}] ${c.title}`.slice(0, 60) }),
  });
  const conversationId = conv?.data?.id || conv?.id;
  if (!conversationId) throw new Error('创建会话失败：响应无 id');

  // fixture URL 注入：A 组用例 task 只描述 DOM 陷阱、不含具体地址，需据 requires 的 fixture:slug 补上。
  const url = cfg.fixtureBase ? fixtureUrlFor(c, cfg.fixtureBase) : undefined;
  // file:<name> 需求（如 A3 上传）→ 指向工作目录里的样例文件，给智能体可上传的真实路径。
  const fileName = (c.requires || []).map(String).find((r) => r.startsWith('file:'))?.slice('file:'.length);
  const fileHint = fileName && cfg.workspaceDir ? `本地待上传文件路径：${cfg.workspaceDir}\\${fileName}` : '';
  const taskText = [
    url ? `目标页面：${url}（先用 browser_navigate 打开该地址，再在其上完成任务）` : '',
    fileHint,
    c.task || c.title,
  ].filter(Boolean).join('\n');

  const created = await api(cfg, '/api/llm/tasks', {
    method: 'POST',
    body: JSON.stringify({
      conversationId,
      platformId: cfg.platformId,
      modelId: cfg.modelId,
      agentId: c.agentHint || cfg.pageAgentId || cfg.agentId,
      userContent: taskText,
      modeFlags: { plan: /计划|分解/.test(c.title) },
      permissionMode: cfg.permissionMode,
      ...(cfg.workspaceDir ? { workspaceDir: cfg.workspaceDir, pathGuard: 'off' } : {}),
    }),
  });
  const taskId = created?.data?.taskId;
  if (!taskId) throw new Error('创建任务失败：响应无 taskId');

  // 轮询到终态（不订阅）；超时则记 timeout 并保留已发生的 partial 轨迹。
  let finalStatus: Trajectory['finalStatus'] = 'timeout';
  const t0 = Date.now();
  while (Date.now() - t0 < cfg.perTaskTimeoutMs) {
    await new Promise((r) => setTimeout(r, 3000));
    const s = await api(cfg, `/api/llm/tasks/${taskId}`).catch(() => null);
    const st = s?.data?.status ?? s?.status;
    if (st === 'completed') { finalStatus = 'completed'; break; }
    if (st === 'aborted') { finalStatus = 'aborted'; break; }
    if (st === 'error' || st === 'failed') { finalStatus = 'error'; break; }
    if (st === 'force_stopped') { finalStatus = 'force_stopped'; break; }
  }

  // 终态后补放历史事件采集（此刻订阅不再触发新浏览器执行）。
  const harvest = await harvestStreamAfterDone(cfg, taskId);
  const resolvedStatus = finalStatus !== 'timeout' ? finalStatus : harvest.finalStatus;
  const rb = await readbackConversationMeta(cfg, conversationId);
  return finalizeLiveTrajectory(c, harvest.events, {
    finalStatus: resolvedStatus,
    finalReport: harvest.finalReport,
    taskId,
    conversationId,
    sawPlan: harvest.sawPlan,
    planTimes: harvest.planTimes,
    rb,
    browserHeadless: true,
  });
}

function needsBrowser(c: EvalCase): boolean {
  return (c.requires || []).some((r) => /browser|页面|page|fixture:/.test(String(r))) || /browser_|页面|网页/.test(c.title + c.failureMode);
}

/** 跑一组 live 用例，返回注入 runSuite 的 Map。 */
export async function collectLiveSuite(cfg: LiveConfig, cases: EvalCase[]): Promise<Map<string, Trajectory>> {
  const map = new Map<string, Trajectory>();
  for (const c of cases) {
    try {
      map.set(c.id, await runLiveCase(cfg, c));
    } catch (e) {
      // 采集失败也进结果集（runCase 拿到注入失败会标 error），这里给一条空轨迹带 meta。
      map.set(c.id, {
        caseId: c.id, finalStatus: 'error', steps: [], forceStopCount: 0, loopBlockCount: 0,
        meta: { collectError: e instanceof Error ? e.message : String(e) },
      });
    }
  }
  return map;
}
