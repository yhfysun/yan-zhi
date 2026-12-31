// pass^k 任务集核心库（2026-12-31，Agent 工程底盘优化 P0-1）。
//
// 纯逻辑、零依赖（node 直接跑，vitest 直接 import）：任务集校验、声明式成功判定、
// 聚合统计。执行面（HTTP/SSE 适配）在 passk-run.mjs —— 两者分离，判定口径不漂移。
//
// 指标口径（τ-bench，arXiv:2406.12045）：
//   pass^1 = 单次运行通过率的任务平均；
//   pass^k = 每个任务独立跑 k 次、k 次全对才算过，再对任务取平均 ——
//   「能上线」的口径，与代码生成的 pass@k（k 次只要一次过）正好相反。
//
// 判定只支持机器可检查的声明式条件（对齐 skill-eval 的形制）：
//   expect.mustInclude / mustNotInclude   —— 终态 assistant 正文包含/不包含
//   expect.fileExists                     —— 工作目录内文件存在
//   expect.fileMatches                    —— 文件内容正则/包含断言
//   可选 responseMatches                  —— 终态正文正则断言

/** 任务集 schema 版本 */
export const TASKSET_SCHEMA_VERSION = 1;

/**
 * 校验任务集。返回 { ok, errors } —— errors 每条带 `task[i].field` 定位。
 * 只做结构校验（不跑网络不跑模型），供 CLI 与测试共用。
 */
export function validateTaskSet(taskset) {
  const errors = [];
  if (!taskset || typeof taskset !== 'object') return { ok: false, errors: ['taskset 必须是对象'] };
  if (taskset.schemaVersion !== TASKSET_SCHEMA_VERSION) {
    errors.push(`schemaVersion 必须是 ${TASKSET_SCHEMA_VERSION}，收到 ${JSON.stringify(taskset.schemaVersion)}`);
  }
  if (!Array.isArray(taskset.tasks) || taskset.tasks.length === 0) {
    errors.push('tasks 必须是非空数组');
    return { ok: false, errors };
  }
  const seenIds = new Set();
  taskset.tasks.forEach((t, i) => {
    const at = `tasks[${i}]`;
    if (!t || typeof t !== 'object') { errors.push(`${at} 必须是对象`); return; }
    if (!t.id || typeof t.id !== 'string') errors.push(`${at}.id 必须是非空字符串`);
    else if (seenIds.has(t.id)) errors.push(`${at}.id 重复：${t.id}`);
    else seenIds.add(t.id);
    if (!t.prompt || typeof t.prompt !== 'string') errors.push(`${at}.prompt 必须是非空字符串`);
    if (t.mode != null && !/^[a-z][a-z0-9-]{1,31}$/.test(String(t.mode))) errors.push(`${at}.mode 非法：${t.mode}`);
    const expect = t.expect;
    if (!expect || typeof expect !== 'object') {
      errors.push(`${at}.expect 必须是对象（至少一条机器可判定条件）`);
    } else {
      const kinds = ['mustInclude', 'mustNotInclude', 'fileExists', 'fileMatches', 'responseMatches'];
      const hasAny = kinds.some((k) => Array.isArray(expect[k]) && expect[k].length > 0);
      if (!hasAny) errors.push(`${at}.expect 至少要有一条判定条件（${kinds.join('/')}）`);
      for (const k of kinds) {
        if (expect[k] != null && !Array.isArray(expect[k])) errors.push(`${at}.expect.${k} 必须是数组`);
      }
      for (const fm of Array.isArray(expect.fileMatches) ? expect.fileMatches : []) {
        if (!fm?.path || typeof fm.path !== 'string') errors.push(`${at}.expect.fileMatches[].path 必填`);
        if (!fm?.mustInclude && !fm?.regex) errors.push(`${at}.expect.fileMatches[] 需要 mustInclude 或 regex`);
      }
    }
    if (t.critical != null && typeof t.critical !== 'boolean') errors.push(`${at}.critical 必须是布尔`);
    if (t.tags != null && !Array.isArray(t.tags)) errors.push(`${at}.tags 必须是数组`);
  });
  return { ok: errors.length === 0, errors };
}

/** 把单条判定结果压成字符串（失败聚合用） */
function checkFailure(kind, detail) { return `${kind}: ${detail}`; }

/**
 * 对一次运行结果评估全部判定条件。
 * @param result {{ finalAnswer: string, files: Record<string,string> }}
 *   files 为「工作目录相对路径 → 文件内容」快照（由 runner 在任务终态后采集）。
 * @returns {{ passed: boolean, failures: string[] }}
 */
export function evaluateChecks(result, expect) {
  const failures = [];
  const answer = String(result?.finalAnswer ?? '');
  const files = result?.files && typeof result.files === 'object' ? result.files : {};

  for (const s of Array.isArray(expect?.mustInclude) ? expect.mustInclude : []) {
    if (!answer.includes(String(s))) failures.push(checkFailure('mustInclude', `终态回复缺少「${s}」`));
  }
  for (const s of Array.isArray(expect?.mustNotInclude) ? expect.mustNotInclude : []) {
    if (answer.includes(String(s))) failures.push(checkFailure('mustNotInclude', `终态回复出现了「${s}」`));
  }
  for (const p of Array.isArray(expect?.fileExists) ? expect.fileExists : []) {
    if (!(p in files) || files[p] == null) failures.push(checkFailure('fileExists', `工作目录缺文件 ${p}`));
  }
  for (const fm of Array.isArray(expect?.fileMatches) ? expect.fileMatches : []) {
    const content = files[fm.path];
    if (content == null) { failures.push(checkFailure('fileMatches', `文件不存在 ${fm.path}`)); continue; }
    if (fm.mustInclude && !String(content).includes(String(fm.mustInclude))) {
      failures.push(checkFailure('fileMatches', `${fm.path} 缺少「${fm.mustInclude}」`));
    }
    if (fm.regex) {
      let re;
      try { re = new RegExp(fm.regex, fm.flags || 'm'); } catch { failures.push(checkFailure('fileMatches', `${fm.path} 非法正则 ${fm.regex}`)); continue; }
      if (!re.test(String(content))) failures.push(checkFailure('fileMatches', `${fm.path} 不匹配 /${fm.regex}/`));
    }
  }
  for (const rm of Array.isArray(expect?.responseMatches) ? expect.responseMatches : []) {
    if (!rm?.regex) { failures.push(checkFailure('responseMatches', '缺少 regex')); continue; }
    let re;
    try { re = new RegExp(rm.regex, rm.flags || 's'); } catch { failures.push(checkFailure('responseMatches', `非法正则 ${rm.regex}`)); continue; }
    if (!re.test(answer)) failures.push(checkFailure('responseMatches', `终态回复不匹配 /${rm.regex}/`));
  }
  return { passed: failures.length === 0, failures };
}

/**
 * 聚合 k 遍运行结果。
 * @param runs Array<{ taskId, runIndex, passed, failures, costTokens, durationMs, error? }>
 * @returns {{
 *   pass1: number,          // 0..1 单次通过率（任务平均）
 *   passK: number,          // 0..1 全对率（任务平均）
 *   perTask: Array<{ taskId, critical, tags, totalRuns, passedRuns, pass1, allPassed, failures: string[] }>,
 *   totalCostTokens, totalDurationMs, runErrors: string[]
 * }}
 */
export function aggregateRuns(runs) {
  const byTask = new Map();
  for (const r of Array.isArray(runs) ? runs : []) {
    if (!byTask.has(r.taskId)) {
      byTask.set(r.taskId, { taskId: r.taskId, critical: !!r.critical, tags: r.tags || [], entries: [] });
    }
    byTask.get(r.taskId).entries.push(r);
  }
  const perTask = [];
  let pass1Sum = 0;
  let passKSum = 0;
  let totalCostTokens = 0;
  let totalDurationMs = 0;
  const runErrors = [];
  for (const { taskId, critical, tags, entries } of byTask.values()) {
    const passedRuns = entries.filter((e) => e.passed).length;
    const allPassed = entries.length > 0 && passedRuns === entries.length;
    const failures = entries.flatMap((e) => (e.failures || []).map((f) => `run${e.runIndex ?? '?'} · ${f}`));
    for (const e of entries) {
      totalCostTokens += e.costTokens || 0;
      totalDurationMs += e.durationMs || 0;
      if (e.error) runErrors.push(`${taskId} run${e.runIndex ?? '?'}: ${e.error}`);
    }
    perTask.push({
      taskId, critical, tags,
      totalRuns: entries.length,
      passedRuns,
      pass1: entries.length ? passedRuns / entries.length : 0,
      allPassed,
      failures,
    });
    pass1Sum += entries.length ? passedRuns / entries.length : 0;
    passKSum += allPassed ? 1 : 0;
  }
  const taskCount = perTask.length || 1;
  return {
    pass1: pass1Sum / taskCount,
    passK: passKSum / taskCount,
    perTask,
    totalCostTokens,
    totalDurationMs,
    runErrors,
  };
}

/** 解析 SSE 文本帧为事件数组（[{ event, data }]）；不完整帧由调用方拼接 */
export function parseSseChunk(chunkText) {
  const events = [];
  for (const block of String(chunkText || '').split('\n\n')) {
    const lines = block.split('\n');
    let event = '';
    const dataLines = [];
    for (const line of lines) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
    }
    if (event || dataLines.length) {
      events.push({ event, data: dataLines.join('\n') });
    }
  }
  return events;
}
