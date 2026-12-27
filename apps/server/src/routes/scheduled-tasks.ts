import { Router, Request, Response } from 'express';
import { v4 as uuid } from 'uuid';
import { authMiddleware } from '../auth.js';
import { getExecutionProfile, type ExecutionProfile } from '../execution-profile.js';
import { requestExecutionProfile } from '../services/request-provenance.js';
import { db } from '../db.js';
import { computeNextRun, nextCronTime, runScheduledTask, refreshScheduledTaskScheduler, parseSchedule } from '../services/scheduled-tasks.js';
import { listTaskTemplates, getTaskTemplate, renderTaskTemplatePrompt } from '../services/task-templates.js';
import {
  auditScheduledRunbookApproval,
  latestScheduledRunbookRun,
  prepareScheduledRunbookBinding,
} from '../plugins/ops-shell.js';

const router = Router();
router.use(authMiddleware);

function normalizeTaskType(raw: unknown): 'chat' | 'workflow' | 'runbook' | 'rpa_script' | 'agent_job' {
  if (raw === 'workflow') return 'workflow';
  if (raw === 'runbook') return 'runbook';
  if (raw === 'rpa_script') return 'rpa_script';
  if (raw === 'agent_job') return 'agent_job';
  return 'chat';
}

function rowToTask(r: any) {
  const executionProfile: ExecutionProfile = r.execution_profile === 'hosted_network'
    ? 'hosted_network'
    : r.execution_profile === 'local_desktop' ? 'local_desktop' : getExecutionProfile();
  return {
    id: r.id,
    executionProfile,
    name: r.name,
    prompt: r.prompt,
    cronExpr: r.cron_expr,
    intervalMinutes: r.interval_minutes,
    conversationId: r.conversation_id,
    agentId: r.agent_id,
    platformId: r.platform_id,
    modelId: r.model_id,
    spaceId: r.space_id,
    groupId: r.group_id,
    // 任务类型与工作流字段（DB 列早已预留，此前只差这层读写）
    taskType: normalizeTaskType(r.task_type),
    workflowAgentId: r.workflow_agent_id ?? null,
    workflowBundle: (() => { try { return r.workflow_bundle_json ? JSON.parse(r.workflow_bundle_json) : null; } catch { return null; } })(),
    workflowInputs: (() => { try { return r.workflow_inputs_json ? JSON.parse(r.workflow_inputs_json) : null; } catch { return null; } })(),
    runbookId: r.runbook_id ?? null,
    runbookName: r.runbook_name ?? null,
    runbookVersion: r.runbook_version ?? null,
    runbookInputs: (() => { try { return r.runbook_inputs_json ? JSON.parse(r.runbook_inputs_json) : null; } catch { return null; } })(),
    runbookApprovalRequired: r.runbook_approval_required === 1,
    runbookApproval: (() => { try { return r.runbook_approval_json ? JSON.parse(r.runbook_approval_json) : null; } catch { return null; } })(),
    lastRunbookRun: r.task_type === 'runbook' ? latestScheduledRunbookRun(r.id) : null,
    rpaScriptId: r.rpa_script_id ?? null,
    rpaScriptName: r.rpa_script_name ?? null,
    rpaScriptVersion: r.rpa_script_version ?? null,
    rpaInputs: (() => { try { return r.rpa_inputs_json ? JSON.parse(r.rpa_inputs_json) : null; } catch { return null; } })(),
    agentJobConfig: (() => { try { return r.agent_job_config_json ? JSON.parse(r.agent_job_config_json) : null; } catch { return null; } })(),
    schedule: parseSchedule(r.schedule_json),
    expireAt: r.expire_at ?? null,
    enabled: !!r.enabled,
    lastRunAt: r.last_run_at,
    nextRunAt: r.next_run_at,
    precheckCmd: r.precheck_cmd ?? '',
    precheckTimeoutMs: Number(r.precheck_timeout_ms) || 60_000,
    templateId: r.template_id ?? null,
    lastResult: r.last_result ?? null,
    lastError: r.last_error ?? null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

/** 校验调度配置：interval 优先，其次 cron（5 字段分钟粒度）；返回错误信息或 null */
function validateSchedule(intervalMinutes?: number | null, cronExpr?: string | null, schedule?: unknown): string | null {
  if (schedule) return null;
  if (intervalMinutes && intervalMinutes > 0) return null;
  if (cronExpr && cronExpr.trim()) {
    return nextCronTime(cronExpr, Date.now()) === null ? 'cron 表达式无效（应为 5 字段分钟粒度，如 "30 9 * * *"）' : null;
  }
  return '请设置定时方式';
}

/** 校验会话归属（不属于当前用户时返回 null） */
function ownConversationId(userId: string, conversationId?: string | null): string | null {
  if (!conversationId) return null;
  const conv = db.prepare('SELECT id FROM conversation WHERE id = ? AND user_id = ?').get(conversationId, userId);
  return conv ? conversationId : null;
}

// GET /api/scheduled-tasks —— 任务列表
router.get('/', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const rows = db.prepare('SELECT * FROM scheduled_task WHERE user_id = ? ORDER BY created_at DESC').all(userId);
  res.json({ data: rows.map(rowToTask) });
});

// GET /api/scheduled-tasks/templates —— 任务托管模板目录（灵光 P0）
router.get('/templates', (_req: Request, res: Response) => {
  res.json({ data: listTaskTemplates() });
});

// POST /api/scheduled-tasks/from-template —— 从模板创建任务；不可逆模板需显式 confirm 且默认停用
router.post('/from-template', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const body = req.body || {};
  const template = getTaskTemplate(String(body.templateId || ''));
  if (!template) { res.status(404).json({ error: '任务模板不存在' }); return; }
  if (template.risk === 'irreversible' && body.confirm !== true) {
    res.status(428).json({
      error: '该模板涉及对外/不可逆动作，需要显式确认后再创建（且默认停用、执行前仍需审批）',
      requiresConfirmation: true,
      template,
    });
    return;
  }
  const cronExpr = body.cronExpr !== undefined ? body.cronExpr : template.schedule.cronExpr;
  const intervalMinutes = body.intervalMinutes !== undefined ? body.intervalMinutes : template.schedule.intervalMinutes;
  const schedule = body.schedule;
  const scheduleError = validateSchedule(intervalMinutes, cronExpr, schedule);
  if (scheduleError) { res.status(400).json({ error: scheduleError }); return; }
  const name = String(body.name || template.name).trim();
  const prompt = String(body.prompt || renderTaskTemplatePrompt(template, body.variables || {})).trim();
  if (!prompt) { res.status(400).json({ error: '模板 prompt 为空' }); return; }
  const requestedEnabled = body.enabled !== undefined ? !!body.enabled : template.defaultEnabled;
  // 不可逆模板即便确认创建也默认停用，需用户手动启用
  const isEnabled = template.risk === 'irreversible' ? (body.enabled === true) : requestedEnabled;
  const id = uuid();
  const now = Date.now();
  const executionProfile = requestExecutionProfile(req);
  const scheduleJson = schedule ? JSON.stringify(schedule) : null;
  const expireAt = body.expireAt || null;
  db.prepare(
    'INSERT INTO scheduled_task (id, user_id, execution_profile, name, prompt, cron_expr, interval_minutes, conversation_id, agent_id, platform_id, model_id, space_id, group_id, schedule_json, expire_at, enabled, task_type, template_id, workspace_id, last_run_at, next_run_at, precheck_cmd, precheck_timeout_ms, last_result, last_error, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, NULL, NULL, ?, ?)',
  ).run(
    id, userId, executionProfile, name, prompt, cronExpr || null, intervalMinutes || null,
    ownConversationId(userId, body.conversationId), body.agentId || null, body.platformId || null, body.modelId || null,
    body.spaceId || null, body.groupId || null, scheduleJson, expireAt,
    isEnabled ? 1 : 0, 'chat', template.id,
    (req as any).workspace?.workspace?.id || null,
    isEnabled ? computeNextRun({ interval_minutes: intervalMinutes, cron_expr: cronExpr, schedule_json: scheduleJson, expire_at: expireAt }, now) : null,
    String(body.precheckCmd || '').trim() || null,
    Math.max(1_000, Math.min(Number(body.precheckTimeoutMs) || 60_000, 300_000)),
    now, now,
  );
  const row = db.prepare('SELECT * FROM scheduled_task WHERE id = ?').get(id);
  refreshScheduledTaskScheduler();
  res.json({ data: { ...rowToTask(row), templateRisk: template.risk, requiresApproval: template.requiresApproval } });
});

// POST /api/scheduled-tasks —— 创建任务
router.post('/', async (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const { name, prompt, cronExpr, intervalMinutes, conversationId, agentId, platformId, modelId, spaceId, groupId, schedule, expireAt, enabled, precheckCmd, precheckTimeoutMs } = req.body || {};
  const {
    taskType, workflowAgentId, workflowBundle, workflowInputs,
    runbookId, runbookVersion, runbookInputs, approveProductionWrite,
    rpaScriptId, rpaScriptVersion, rpaInputs, agentJobConfig,
  } = req.body || {};
  if (!name || !String(name).trim()) { res.status(400).json({ error: '任务名称为必填项' }); return; }
  const scheduleError = validateSchedule(intervalMinutes, cronExpr, schedule);
  if (scheduleError) { res.status(400).json({ error: scheduleError }); return; }

  const normalizedTaskType = normalizeTaskType(taskType);
  // 工作流型任务必须指定工作流（否则调度时才发现跑不了，白等一个周期）
  const isWorkflowTask = normalizedTaskType === 'workflow';
  const isRunbookTask = normalizedTaskType === 'runbook';
  const isRpaTask = normalizedTaskType === 'rpa_script';
  if (isWorkflowTask && !workflowAgentId && !workflowBundle?.agent?.workflow) {
    res.status(400).json({ error: '工作流任务需要指定 workflowAgentId' });
    return;
  }
  if (!isWorkflowTask && !isRunbookTask && !isRpaTask && !prompt) {
    res.status(400).json({ error: '对话任务需要填写 prompt' });
    return;
  }
  if (normalizedTaskType === 'agent_job') {
    if (!agentId) {
      res.status(400).json({ error: 'AI 工作单定时任务需要指定 agentId' });
      return;
    }
    if (agentJobConfig !== undefined && (!agentJobConfig || typeof agentJobConfig !== 'object' || Array.isArray(agentJobConfig))) {
      res.status(400).json({ error: 'agentJobConfig 必须是对象' });
      return;
    }
  }
  let rpaBinding: { id: string; name: string; version: number; inputs: Record<string, unknown> } | null = null;
  if (isRpaTask) {
    if (!rpaScriptId) {
      res.status(400).json({ error: 'RPA 任务需要指定 rpaScriptId' });
      return;
    }
    if (rpaInputs !== undefined && (!rpaInputs || typeof rpaInputs !== 'object' || Array.isArray(rpaInputs))) {
      res.status(400).json({ error: 'RPA 参数必须是对象' });
      return;
    }
    const script = (await import('../services/automation.js')).getAutomationScript(userId, String(rpaScriptId));
    if (!script) {
      res.status(404).json({ error: '自动化脚本不存在' });
      return;
    }
    const version = rpaScriptVersion == null ? script.publishedVersion : Number(rpaScriptVersion);
    if (!version || version !== script.publishedVersion) {
      res.status(400).json({ error: 'RPA 定时任务必须绑定当前已发布版本' });
      return;
    }
    rpaBinding = { id: script.id, name: script.name, version, inputs: rpaInputs || {} };
  }
  let runbookBinding: Awaited<ReturnType<typeof prepareScheduledRunbookBinding>> | null = null;
  if (isRunbookTask) {
    if (!runbookId) {
      res.status(400).json({ error: 'Runbook 任务需要指定 runbookId' });
      return;
    }
    if (runbookInputs !== undefined && (!runbookInputs || typeof runbookInputs !== 'object' || Array.isArray(runbookInputs))) {
      res.status(400).json({ error: 'Runbook 参数必须是对象' });
      return;
    }
    try {
      runbookBinding = await prepareScheduledRunbookBinding(
        userId,
        String(runbookId),
        runbookInputs || {},
        runbookVersion === undefined || runbookVersion === null ? undefined : Number(runbookVersion),
        { allowStandingApproval: true },
      );
      if (runbookBinding.requiresStandingApproval && approveProductionWrite !== true) {
        res.status(428).json({
          error: runbookBinding.policyReason || '生产写 Runbook 需要显式长期授权',
          requiresStandingApproval: true,
          approvalFingerprint: runbookBinding.approvalFingerprint,
        });
        return;
      }
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Runbook 调度配置无效' });
      return;
    }
  }

  const id = uuid();
  const now = Date.now();
  const executionProfile = requestExecutionProfile(req);
  const isEnabled = enabled === undefined ? true : !!enabled;
  const scheduleJson = schedule ? JSON.stringify(schedule) : null;
  const runbookApproval = runbookBinding?.requiresStandingApproval
    ? {
        approvedBy: userId,
        approvedAt: now,
        fingerprint: runbookBinding.approvalFingerprint,
        reason: runbookBinding.policyReason,
      }
    : null;
  db.prepare(
    'INSERT INTO scheduled_task (id, user_id, execution_profile, name, prompt, cron_expr, interval_minutes, conversation_id, agent_id, platform_id, model_id, space_id, group_id, schedule_json, expire_at, enabled, task_type, workflow_agent_id, workflow_bundle_json, workflow_inputs_json, runbook_id, runbook_name, runbook_version, runbook_inputs_json, runbook_approval_required, runbook_approval_json, rpa_script_id, rpa_script_name, rpa_script_version, rpa_inputs_json, agent_job_config_json, workspace_id, last_run_at, next_run_at, precheck_cmd, precheck_timeout_ms, last_result, last_error, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, NULL, NULL, ?, ?)',
  ).run(
    id, userId, executionProfile, String(name).trim(), prompt || null, cronExpr || null, intervalMinutes || null,
    ownConversationId(userId, conversationId), agentId || null, platformId || null, modelId || null, spaceId || null, groupId || null,
    scheduleJson, expireAt || null,
    isEnabled ? 1 : 0,
    normalizedTaskType,
    workflowAgentId || null,
    workflowBundle ? JSON.stringify(workflowBundle) : null,
    workflowInputs ? JSON.stringify(workflowInputs) : null,
    runbookBinding?.runbookId || null,
    runbookBinding?.runbookName || null,
    runbookBinding?.runbookVersion || null,
    runbookBinding ? JSON.stringify(runbookBinding.inputParams) : null,
    runbookBinding?.requiresStandingApproval ? 1 : 0,
    runbookApproval ? JSON.stringify(runbookApproval) : null,
    rpaBinding?.id || null,
    rpaBinding?.name || null,
    rpaBinding?.version || null,
    rpaBinding ? JSON.stringify(rpaBinding.inputs) : null,
    agentJobConfig ? JSON.stringify(agentJobConfig) : null,
    (req as any).workspace?.workspace?.id || null,
    isEnabled ? computeNextRun({ interval_minutes: intervalMinutes, cron_expr: cronExpr, schedule_json: scheduleJson, expire_at: expireAt || null }, now) : null,
    String(precheckCmd || '').trim() || null,
    Math.max(1_000, Math.min(Number(precheckTimeoutMs) || 60_000, 300_000)),
    now, now,
  );
  if (runbookApproval && runbookBinding) {
    await auditScheduledRunbookApproval({
      scheduledTaskId: id,
      runbookName: runbookBinding.runbookName,
      runbookVersion: runbookBinding.runbookVersion,
      approvedBy: userId,
      approvedAt: runbookApproval.approvedAt,
    });
  }
  const row = db.prepare('SELECT * FROM scheduled_task WHERE id = ?').get(id);
  refreshScheduledTaskScheduler();
  res.json({ data: rowToTask(row) });
});

// PATCH /api/scheduled-tasks/:id —— 更新任务（含启用/停用）
router.patch('/:id', async (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const id = req.params.id;
  const existing = db.prepare('SELECT * FROM scheduled_task WHERE id = ? AND user_id = ?').get(id, userId) as any;
  if (!existing) { res.status(404).json({ error: '任务不存在' }); return; }

  const body = req.body || {};
  const nextTaskType = body.taskType !== undefined
    ? normalizeTaskType(body.taskType)
    : normalizeTaskType(existing.task_type);
  const nextPrompt = body.prompt !== undefined ? body.prompt : existing.prompt;
  if (nextTaskType === 'chat' && !String(nextPrompt || '').trim()) {
    res.status(400).json({ error: '对话任务需要填写 prompt' });
    return;
  }
  if (nextTaskType === 'agent_job' && !String(body.agentId !== undefined ? body.agentId : existing.agent_id || '').trim()) {
    res.status(400).json({ error: 'AI 工作单定时任务需要指定 agentId' });
    return;
  }
  const nextWorkflowId = body.workflowAgentId !== undefined ? body.workflowAgentId : existing.workflow_agent_id;
  const nextWorkflowBundle = body.workflowBundle !== undefined
    ? body.workflowBundle
    : (() => { try { return existing.workflow_bundle_json ? JSON.parse(existing.workflow_bundle_json) : null; } catch { return null; } })();
  if (nextTaskType === 'workflow' && !nextWorkflowId && !nextWorkflowBundle?.agent?.workflow) {
    res.status(400).json({ error: '工作流任务需要指定 workflowAgentId' });
    return;
  }
  const intervalMinutes = body.intervalMinutes !== undefined ? body.intervalMinutes : existing.interval_minutes;
  const cronExpr = body.cronExpr !== undefined ? body.cronExpr : existing.cron_expr;
  const scheduleBody = body.schedule !== undefined ? body.schedule : parseSchedule(existing.schedule_json);
  const scheduleError = validateSchedule(intervalMinutes, cronExpr, scheduleBody);
  if (scheduleError) { res.status(400).json({ error: scheduleError }); return; }

  const sets: string[] = [];
  const vals: any[] = [];
  const requestProfile = requestExecutionProfile(req);
  const nextExecutionProfile: ExecutionProfile = existing.execution_profile === 'hosted_network'
    || requestProfile === 'hosted_network'
    ? 'hosted_network'
    : 'local_desktop';
  sets.push('execution_profile = ?');
  vals.push(nextExecutionProfile);
  if (nextTaskType === 'rpa_script') {
    const nextRpaId = body.rpaScriptId !== undefined ? body.rpaScriptId : existing.rpa_script_id;
    const script = nextRpaId ? (await import('../services/automation.js')).getAutomationScript(userId, String(nextRpaId)) : null;
    if (!script?.publishedVersion) {
      res.status(400).json({ error: 'RPA 定时任务必须绑定已发布脚本' });
      return;
    }
    const version = body.rpaScriptVersion !== undefined ? Number(body.rpaScriptVersion) : Number(existing.rpa_script_version || script.publishedVersion);
    if (version !== script.publishedVersion) {
      res.status(400).json({ error: 'RPA 定时任务必须绑定当前已发布版本' });
      return;
    }
    const inputs = body.rpaInputs !== undefined ? body.rpaInputs : (() => {
      try { return JSON.parse(existing.rpa_inputs_json || '{}'); } catch { return {}; }
    })();
    if (!inputs || typeof inputs !== 'object' || Array.isArray(inputs)) {
      res.status(400).json({ error: 'RPA 参数必须是对象' });
      return;
    }
    sets.push('rpa_script_id = ?', 'rpa_script_name = ?', 'rpa_script_version = ?', 'rpa_inputs_json = ?');
    vals.push(script.id, script.name, version, JSON.stringify(inputs));
  } else if (existing.task_type === 'rpa_script') {
    sets.push('rpa_script_id = NULL', 'rpa_script_name = NULL', 'rpa_script_version = NULL', 'rpa_inputs_json = NULL');
  }
  if (body.name !== undefined) {
    if (!String(body.name).trim()) { res.status(400).json({ error: '任务名称不能为空' }); return; }
    sets.push('name = ?'); vals.push(String(body.name).trim());
  }
  if (body.prompt !== undefined) { sets.push('prompt = ?'); vals.push(body.prompt || null); }
  if (body.cronExpr !== undefined) { sets.push('cron_expr = ?'); vals.push(body.cronExpr || null); }
  if (body.intervalMinutes !== undefined) { sets.push('interval_minutes = ?'); vals.push(body.intervalMinutes || null); }
  if (body.conversationId !== undefined) {
    sets.push('conversation_id = ?'); vals.push(ownConversationId(userId, body.conversationId));
  }
  if (body.agentId !== undefined) { sets.push('agent_id = ?'); vals.push(body.agentId || null); }
  if (body.platformId !== undefined) { sets.push('platform_id = ?'); vals.push(body.platformId || null); }
  if (body.modelId !== undefined) { sets.push('model_id = ?'); vals.push(body.modelId || null); }
  if (body.spaceId !== undefined) { sets.push('space_id = ?'); vals.push(body.spaceId || null); }
  if (body.groupId !== undefined) { sets.push('group_id = ?'); vals.push(body.groupId || null); }
  if (body.schedule !== undefined) { sets.push('schedule_json = ?'); vals.push(body.schedule ? JSON.stringify(body.schedule) : null); }
  if (body.expireAt !== undefined) { sets.push('expire_at = ?'); vals.push(body.expireAt || null); }
  if (body.enabled !== undefined) { sets.push('enabled = ?'); vals.push(body.enabled ? 1 : 0); }
  if (body.precheckCmd !== undefined) { sets.push('precheck_cmd = ?'); vals.push(String(body.precheckCmd || '').trim() || null); }
  if (body.precheckTimeoutMs !== undefined) {
    sets.push('precheck_timeout_ms = ?');
    vals.push(Math.max(1_000, Math.min(Number(body.precheckTimeoutMs) || 60_000, 300_000)));
  }
  // 任务类型与固定绑定：Runbook 保存时再次校验参数和生产连接安全策略
  if (body.taskType !== undefined) {
    sets.push('task_type = ?'); vals.push(nextTaskType);
  }
  if (body.workflowAgentId !== undefined) { sets.push('workflow_agent_id = ?'); vals.push(body.workflowAgentId || null); }
  if (body.workflowBundle !== undefined) { sets.push('workflow_bundle_json = ?'); vals.push(body.workflowBundle ? JSON.stringify(body.workflowBundle) : null); }
  if (body.workflowInputs !== undefined) { sets.push('workflow_inputs_json = ?'); vals.push(body.workflowInputs ? JSON.stringify(body.workflowInputs) : null); }
  if (body.agentJobConfig !== undefined) {
    if (body.agentJobConfig !== null && (typeof body.agentJobConfig !== 'object' || Array.isArray(body.agentJobConfig))) {
      res.status(400).json({ error: 'agentJobConfig 必须是对象' });
      return;
    }
    sets.push('agent_job_config_json = ?');
    vals.push(body.agentJobConfig ? JSON.stringify(body.agentJobConfig) : null);
  }
  let approvalAudit: { runbookName: string; runbookVersion: number; approvedAt: number } | null = null;
  if (nextTaskType === 'runbook') {
    const runbookBindingChanged =
      existing.task_type !== 'runbook' ||
      body.runbookId !== undefined ||
      body.runbookVersion !== undefined ||
      body.runbookInputs !== undefined;
    if (runbookBindingChanged) {
      const nextRunbookId = body.runbookId !== undefined ? body.runbookId : existing.runbook_id;
      if (!nextRunbookId) { res.status(400).json({ error: 'Runbook 任务需要指定 runbookId' }); return; }
      const existingInputs = (() => {
        try { return JSON.parse(existing.runbook_inputs_json || '{}'); } catch { return {}; }
      })();
      const rawInputs = body.runbookInputs !== undefined ? body.runbookInputs : existingInputs;
      if (!rawInputs || typeof rawInputs !== 'object' || Array.isArray(rawInputs)) {
        res.status(400).json({ error: 'Runbook 参数必须是对象' });
        return;
      }
      const versionRaw = body.runbookVersion !== undefined ? body.runbookVersion : existing.runbook_version;
      try {
        const binding = await prepareScheduledRunbookBinding(
          userId,
          String(nextRunbookId),
          rawInputs,
          versionRaw === undefined || versionRaw === null ? undefined : Number(versionRaw),
          { allowStandingApproval: true },
        );
        sets.push('runbook_id = ?', 'runbook_name = ?', 'runbook_version = ?', 'runbook_inputs_json = ?');
        vals.push(binding.runbookId, binding.runbookName, binding.runbookVersion, JSON.stringify(binding.inputParams));
        let approval: any = null;
        if (binding.requiresStandingApproval) {
          const existingApproval = (() => {
            try { return JSON.parse(existing.runbook_approval_json || 'null'); } catch { return null; }
          })();
          const alreadyApproved =
            existingApproval?.approvedBy === userId &&
            existingApproval?.fingerprint === binding.approvalFingerprint;
          if (alreadyApproved) {
            approval = existingApproval;
          } else if (body.approveProductionWrite === true) {
            approval = {
              approvedBy: userId,
              approvedAt: Date.now(),
              fingerprint: binding.approvalFingerprint,
              reason: binding.policyReason,
            };
            approvalAudit = {
              runbookName: binding.runbookName,
              runbookVersion: binding.runbookVersion,
              approvedAt: approval.approvedAt,
            };
          } else {
            res.status(428).json({
              error: binding.policyReason || '生产写 Runbook 需要显式长期授权',
              requiresStandingApproval: true,
              approvalFingerprint: binding.approvalFingerprint,
            });
            return;
          }
        }
        sets.push('runbook_approval_required = ?', 'runbook_approval_json = ?');
        vals.push(binding.requiresStandingApproval ? 1 : 0, approval ? JSON.stringify(approval) : null);
      } catch (error) {
        res.status(400).json({ error: error instanceof Error ? error.message : 'Runbook 调度配置无效' });
        return;
      }
    }
  } else if (existing.task_type === 'runbook') {
    sets.push(
      'runbook_id = NULL', 'runbook_name = NULL', 'runbook_version = NULL',
      'runbook_inputs_json = NULL', 'runbook_approval_required = 0', 'runbook_approval_json = NULL',
    );
  }
  if (sets.length === 0) { res.json({ data: rowToTask(existing) }); return; }

  // 停用清空 next_run_at；调度配置变化或重新启用时从现在起重算
  const willEnable = body.enabled !== undefined ? !!body.enabled : !!existing.enabled;
  const newScheduleJson = body.schedule !== undefined ? (body.schedule ? JSON.stringify(body.schedule) : null) : existing.schedule_json;
  const newExpireAt = body.expireAt !== undefined ? (body.expireAt || null) : existing.expire_at;
  const scheduleChanged =
    (body.cronExpr !== undefined && body.cronExpr !== existing.cron_expr) ||
    (body.intervalMinutes !== undefined && body.intervalMinutes !== existing.interval_minutes) ||
    (body.schedule !== undefined && newScheduleJson !== (existing.schedule_json || null)) ||
    (body.expireAt !== undefined && newExpireAt !== (existing.expire_at || null));
  if (!willEnable) {
    sets.push('next_run_at = NULL');
  } else if (scheduleChanged || (body.enabled !== undefined && willEnable && !existing.enabled)) {
    sets.push('next_run_at = ?'); vals.push(computeNextRun({ interval_minutes: intervalMinutes, cron_expr: cronExpr, schedule_json: newScheduleJson, expire_at: newExpireAt }, Date.now()));
  }
  sets.push('updated_at = ?'); vals.push(Date.now());
  vals.push(id);
  db.prepare(`UPDATE scheduled_task SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
  if (approvalAudit) {
    await auditScheduledRunbookApproval({
      scheduledTaskId: id,
      runbookName: approvalAudit.runbookName,
      runbookVersion: approvalAudit.runbookVersion,
      approvedBy: userId,
      approvedAt: approvalAudit.approvedAt,
    });
  }
  const row = db.prepare('SELECT * FROM scheduled_task WHERE id = ?').get(id);
  refreshScheduledTaskScheduler();
  res.json({ data: rowToTask(row) });
});

// DELETE /api/scheduled-tasks/:id —— 删除任务（不影响已产生的会话）
router.delete('/:id', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const id = req.params.id;
  const existing = db.prepare('SELECT * FROM scheduled_task WHERE id = ? AND user_id = ?').get(id, userId);
  if (!existing) { res.status(404).json({ error: '任务不存在' }); return; }
  db.prepare('DELETE FROM scheduled_task WHERE id = ?').run(id);
  refreshScheduledTaskScheduler();
  res.json({ ok: true });
});

// POST /api/scheduled-tasks/:id/run —— 立即运行一次
router.post('/:id/run', async (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const task = db.prepare('SELECT * FROM scheduled_task WHERE id = ? AND user_id = ?').get(req.params.id, userId) as any;
  if (!task) { res.status(404).json({ error: '任务不存在' }); return; }
  try {
    const result = await runScheduledTask(task, requestExecutionProfile(req), { bypassPrecheck: true });
    if (!result.ok) {
      res.status(500).json({ error: result.error || '任务执行失败', conversationId: result.conversationId });
      return;
    }
    const row = db.prepare('SELECT * FROM scheduled_task WHERE id = ?').get(task.id);
    res.json({ data: { ...rowToTask(row), conversationId: result.conversationId } });
  } catch (e) {
    res.status(500).json({ error: e instanceof Error ? e.message : '任务执行失败' });
  }
});

// ===== 定时任务分组 =====
// GET /api/scheduled-tasks/groups —— 分组列表
router.get('/groups', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const rows = db.prepare('SELECT * FROM scheduled_task_group WHERE user_id = ? ORDER BY sort_order ASC, created_at ASC').all(userId);
  res.json({ data: rows });
});

// POST /api/scheduled-tasks/groups —— 创建分组
router.post('/groups', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const { name } = req.body || {};
  if (!name || !String(name).trim()) { res.status(400).json({ error: '分组名称为必填项' }); return; }
  const id = uuid();
  const now = Date.now();
  const maxOrder = (db.prepare('SELECT MAX(sort_order) AS m FROM scheduled_task_group WHERE user_id = ?').get(userId) as any)?.m ?? 0;
  db.prepare('INSERT INTO scheduled_task_group (id, user_id, name, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, userId, String(name).trim(), maxOrder + 1, now, now);
  const row = db.prepare('SELECT * FROM scheduled_task_group WHERE id = ?').get(id);
  res.json({ data: row });
});

// PATCH /api/scheduled-tasks/groups/:id —— 重命名分组
router.patch('/groups/:id', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const id = req.params.id;
  const existing = db.prepare('SELECT * FROM scheduled_task_group WHERE id = ? AND user_id = ?').get(id, userId);
  if (!existing) { res.status(404).json({ error: '分组不存在' }); return; }
  const { name } = req.body || {};
  if (!name || !String(name).trim()) { res.status(400).json({ error: '分组名称不能为空' }); return; }
  db.prepare('UPDATE scheduled_task_group SET name = ?, updated_at = ? WHERE id = ?').run(String(name).trim(), Date.now(), id);
  const row = db.prepare('SELECT * FROM scheduled_task_group WHERE id = ?').get(id);
  res.json({ data: row });
});

// DELETE /api/scheduled-tasks/groups/:id —— 删除分组（组内任务移至未分组）
router.delete('/groups/:id', (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const id = req.params.id;
  const existing = db.prepare('SELECT * FROM scheduled_task_group WHERE id = ? AND user_id = ?').get(id, userId);
  if (!existing) { res.status(404).json({ error: '分组不存在' }); return; }
  db.prepare('UPDATE scheduled_task SET group_id = NULL WHERE group_id = ?').run(id);
  db.prepare('DELETE FROM scheduled_task_group WHERE id = ?').run(id);
  refreshScheduledTaskScheduler();
  res.json({ ok: true });
});

export default router;
