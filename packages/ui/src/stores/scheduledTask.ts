// 定时任务 store —— 对话定时任务管理（服务器模式走 API，本地模式走 adapter.db）
import { defineStore } from 'pinia';
import { ref } from 'vue';
import { getPlatformAdapter } from '@yan-zhi/core';
import { uid } from '@yan-zhi/shared';
import { api } from '../api/client';
import { useAuthStore } from './auth';

/** 调度配置（对齐 WorkBuddy：周期 / 间隔 + 有效期） */
export interface ScheduleConfig {
  mode: 'cycle' | 'interval';
  type?: 'once' | 'daily' | 'weekly' | 'biweekly' | 'monthly' | 'yearly';
  datetime?: number;
  time?: string;
  dayOfWeek?: number;
  anchor?: number;
  dayOfMonth?: number;
  month?: number;
  days?: number;
  hours?: number;
  minutes?: number;
  daysOfWeek?: number[];
}

export interface ScheduledRunbookRunSummary {
  runId: string;
  runbookId: string;
  runbookName: string;
  runbookVersion: number;
  status: 'running' | 'success' | 'failed' | 'rolled_back' | 'cancelled';
  startedAt: number;
  finishedAt?: number;
  error?: string;
}

export interface ScheduledRunbookApproval {
  approvedBy: string;
  approvedAt: number;
  fingerprint: string;
  reason?: string;
}

/** 对话定时任务 */
export interface ScheduledTask {
  id: string;
  name: string;
  prompt: string;
  cronExpr?: string | null;
  intervalMinutes?: number | null;
  conversationId?: string | null;
  /** 绑定的智能体：决定任务发起会话的智能体上下文 */
  agentId?: string | null;
  /** 绑定的模型平台：与 modelId 共同决定调用哪个模型 */
  platformId?: string | null;
  /** 绑定的模型：覆盖智能体默认模型 */
  modelId?: string | null;
  /** 绑定的空间：任务发起会话归属的空间 */
  spaceId?: string | null;
  /** 所属分组 */
  groupId?: string | null;
  /** 新调度模型：结构化调度配置（周期/间隔） */
  schedule?: ScheduleConfig | null;
  /** 有效期截止时间戳（ms），过期自动停用 */
  expireAt?: number | null;
  /** 任务类型：chat=对话式；workflow=工作流；runbook=运维流程；agent_job=AI 执行台工作单 */
  taskType?: 'chat' | 'workflow' | 'runbook' | 'rpa_script' | 'agent_job';
  /** 工作流智能体 id（仅 workflow 类型；用于界面展示名称） */
  workflowAgentId?: string | null;
  /** 工作流定义 bundle（仅 workflow 类型；随任务存后端，前端关闭也能跑） */
  workflowBundle?: { agent: any; subAgents?: Record<string, any> } | null;
  /** 工作流输入（仅 workflow 类型） */
  workflowInputs?: Record<string, unknown> | null;
  /** 运维 Runbook 固定版本与入参（仅 runbook 类型） */
  runbookId?: string | null;
  runbookName?: string | null;
  runbookVersion?: number | null;
  runbookInputs?: Record<string, string> | null;
  runbookApprovalRequired?: boolean;
  runbookApproval?: ScheduledRunbookApproval | null;
  approveProductionWrite?: boolean;
  lastRunbookRun?: ScheduledRunbookRunSummary | null;
  rpaScriptId?: string | null;
  rpaScriptName?: string | null;
  rpaScriptVersion?: number | null;
  rpaInputs?: Record<string, unknown> | null;
  agentJobConfig?: {
    concurrencyPolicy?: 'skip' | 'queue' | 'replace';
    repoRoot?: string | null;
    permissionMode?: 'read-only' | 'workspace-write';
    [key: string]: unknown;
  } | null;
  enabled: boolean;
  lastRunAt?: number | null;
  nextRunAt?: number | null;
  precheckCmd?: string | null;
  precheckTimeoutMs?: number | null;
  lastResult?: string | null;
  lastError?: string | null;
  createdAt?: number;
  updatedAt?: number;
}

export interface ScheduledTaskInput {
  name: string;
  prompt: string;
  intervalMinutes?: number | null;
  cronExpr?: string | null;
  conversationId?: string | null;
  agentId?: string | null;
  platformId?: string | null;
  modelId?: string | null;
  spaceId?: string | null;
  groupId?: string | null;
  schedule?: ScheduleConfig | null;
  expireAt?: number | null;
  taskType?: 'chat' | 'workflow' | 'runbook' | 'rpa_script' | 'agent_job';
  workflowAgentId?: string | null;
  workflowBundle?: { agent: any; subAgents?: Record<string, any> } | null;
  workflowInputs?: Record<string, unknown> | null;
  runbookId?: string | null;
  runbookName?: string | null;
  runbookVersion?: number | null;
  runbookInputs?: Record<string, string> | null;
  runbookApprovalRequired?: boolean;
  runbookApproval?: ScheduledRunbookApproval | null;
  rpaScriptId?: string | null;
  rpaScriptName?: string | null;
  rpaScriptVersion?: number | null;
  rpaInputs?: Record<string, unknown> | null;
  precheckCmd?: string | null;
  precheckTimeoutMs?: number | null;
  enabled?: boolean;
}

export interface ScheduledTaskGroup {
  id: string;
  name: string;
  sortOrder?: number;
  createdAt?: number;
  updatedAt?: number;
}

function rowToTask(r: any): ScheduledTask {
  const runbookInputsJson = r.runbook_inputs_json ?? r.runbookInputsJson;
  return {
    id: r.id,
    name: r.name,
    prompt: r.prompt ?? '',
    cronExpr: r.cron_expr ?? r.cronExpr ?? null,
    intervalMinutes: r.interval_minutes ?? r.intervalMinutes ?? null,
    conversationId: r.conversation_id ?? r.conversationId ?? null,
    agentId: r.agent_id ?? r.agentId ?? null,
    platformId: r.platform_id ?? r.platformId ?? null,
    modelId: r.model_id ?? r.modelId ?? null,
    spaceId: r.space_id ?? r.spaceId ?? null,
    groupId: r.group_id ?? r.groupId ?? null,
    schedule: r.schedule_json ? (typeof r.schedule_json === 'string' ? JSON.parse(r.schedule_json) : r.schedule_json) : r.schedule ?? null,
    expireAt: r.expire_at ?? r.expireAt ?? null,
    taskType: (r.task_type ?? r.taskType ?? 'chat') as 'chat' | 'workflow' | 'runbook' | 'rpa_script',
    workflowAgentId: r.workflow_agent_id ?? r.workflowAgentId ?? null,
    workflowBundle: r.workflow_bundle_json ? (typeof r.workflow_bundle_json === 'string' ? JSON.parse(r.workflow_bundle_json) : r.workflow_bundle_json) : r.workflowBundle ?? null,
    workflowInputs: r.workflow_inputs_json ? (typeof r.workflow_inputs_json === 'string' ? JSON.parse(r.workflow_inputs_json) : r.workflow_inputs_json) : r.workflowInputs ?? null,
    runbookId: r.runbook_id ?? r.runbookId ?? null,
    runbookName: r.runbook_name ?? r.runbookName ?? null,
    runbookVersion: r.runbook_version ?? r.runbookVersion ?? null,
    runbookInputs: runbookInputsJson ? (typeof runbookInputsJson === 'string' ? JSON.parse(runbookInputsJson) : runbookInputsJson) : r.runbookInputs ?? null,
    runbookApprovalRequired: !!(r.runbook_approval_required ?? r.runbookApprovalRequired),
    runbookApproval: r.runbook_approval_json
      ? (typeof r.runbook_approval_json === 'string' ? JSON.parse(r.runbook_approval_json) : r.runbook_approval_json)
      : r.runbookApproval ?? null,
    lastRunbookRun: r.last_runbook_run ?? r.lastRunbookRun ?? null,
    rpaScriptId: r.rpa_script_id ?? r.rpaScriptId ?? null,
    rpaScriptName: r.rpa_script_name ?? r.rpaScriptName ?? null,
    rpaScriptVersion: r.rpa_script_version ?? r.rpaScriptVersion ?? null,
    rpaInputs: r.rpa_inputs_json
      ? (typeof r.rpa_inputs_json === 'string' ? JSON.parse(r.rpa_inputs_json) : r.rpa_inputs_json)
      : r.rpaInputs ?? null,
    enabled: !!(r.enabled ?? 1),
    lastRunAt: r.last_run_at ?? r.lastRunAt ?? null,
    nextRunAt: r.next_run_at ?? r.nextRunAt ?? null,
    precheckCmd: r.precheck_cmd ?? r.precheckCmd ?? '',
    precheckTimeoutMs: r.precheck_timeout_ms ?? r.precheckTimeoutMs ?? 60_000,
    lastResult: r.last_result ?? r.lastResult ?? null,
    lastError: r.last_error ?? r.lastError ?? null,
    createdAt: r.created_at ?? r.createdAt,
    updatedAt: r.updated_at ?? r.updatedAt,
  };
}

export const useScheduledTaskStore = defineStore('scheduledTask', () => {
  const tasks = ref<ScheduledTask[]>([]);
  const loading = ref(false);
  /** 定时任务弹窗显隐（顶栏按钮触发） */
  const dialogVisible = ref(false);
  const groups = ref<ScheduledTaskGroup[]>([]);

  const isServerMode = () => useAuthStore().useServerApi;

  async function loadTasks() {
    loading.value = true;
    try {
      if (isServerMode()) {
        const r = await api.get<any[]>('/scheduled-tasks');
        if ('data' in r) {
          tasks.value = (r.data as any[]).map(rowToTask);
        }
      } else {
        const adapter = getPlatformAdapter();
        const rows = await adapter.db.query<any>('SELECT * FROM scheduled_task ORDER BY created_at DESC');
        tasks.value = rows.map(rowToTask);
      }
    } finally {
      loading.value = false;
    }
  }

  async function loadGroups() {
    if (isServerMode()) {
      const r = await api.get<any[]>("/scheduled-tasks/groups");
      if ("data" in r) {
        groups.value = (r.data as any[]).map((g: any) => ({ id: g.id, name: g.name, sortOrder: g.sort_order, createdAt: g.created_at, updatedAt: g.updated_at }));
      }
    } else {
      const adapter = getPlatformAdapter();
      const rows = await adapter.db.query<any>("SELECT * FROM scheduled_task_group ORDER BY sort_order ASC, created_at ASC");
      groups.value = rows.map((g: any) => ({ id: g.id, name: g.name, sortOrder: g.sort_order, createdAt: g.created_at, updatedAt: g.updated_at }));
    }
  }

  async function createGroup(name: string): Promise<ScheduledTaskGroup> {
    if (isServerMode()) {
      const r = await api.post<any>("/scheduled-tasks/groups", { name });
      if ("data" in r) {
        const g = r.data as any;
        const group: ScheduledTaskGroup = { id: g.id, name: g.name, sortOrder: g.sort_order, createdAt: g.created_at, updatedAt: g.updated_at };
        groups.value.push(group);
        return group;
      }
      throw new Error((r as { error?: string }).error || "创建分组失败");
    }
    const adapter = getPlatformAdapter();
    const id = uid("stg_");
    const now = Date.now();
    const maxRows = await adapter.db.query<any>("SELECT MAX(sort_order) AS m FROM scheduled_task_group");
    const maxOrder = maxRows[0]?.m ?? 0;
    await adapter.db.exec("INSERT INTO scheduled_task_group (id, name, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?)", [id, name, maxOrder + 1, now, now]);
    await loadGroups();
    return groups.value.find((g) => g.id === id) || { id, name, sortOrder: maxOrder + 1, createdAt: now, updatedAt: now };
  }

  async function renameGroup(id: string, name: string) {
    if (isServerMode()) {
      const r = await api.patch(`/scheduled-tasks/groups/${id}`, { name });
      if ("error" in r) throw new Error((r as { error?: string }).error || "重命名分组失败");
    } else {
      const adapter = getPlatformAdapter();
      await adapter.db.exec("UPDATE scheduled_task_group SET name = ?, updated_at = ? WHERE id = ?", [name, Date.now(), id]);
    }
    await loadGroups();
  }

  async function deleteGroup(id: string) {
    if (isServerMode()) {
      await api.delete(`/scheduled-tasks/groups/${id}`);
    } else {
      const adapter = getPlatformAdapter();
      await adapter.db.exec("UPDATE scheduled_task SET group_id = NULL WHERE group_id = ?", [id]);
      await adapter.db.exec("DELETE FROM scheduled_task_group WHERE id = ?", [id]);
    }
    await Promise.all([loadGroups(), loadTasks()]);
  }

  async function createTask(input: ScheduledTaskInput): Promise<ScheduledTask> {
    if (isServerMode()) {
      const r = await api.post<any>('/scheduled-tasks', input);
      if ('data' in r) {
        const task = rowToTask(r.data);
        tasks.value.unshift(task);
        return task;
      }
      throw new Error((r as { error?: string }).error || '创建定时任务失败');
    }
    const adapter = getPlatformAdapter();
    const id = uid('st_');
    const now = Date.now();
    const enabled = input.enabled !== false;
    const taskType = input.taskType === 'workflow' ? 'workflow' : input.taskType === 'runbook' ? 'runbook' : input.taskType === 'rpa_script' ? 'rpa_script' : 'chat';
    await adapter.db.exec(
      `INSERT INTO scheduled_task (
        id, name, prompt, cron_expr, interval_minutes, conversation_id, agent_id, platform_id,
        model_id, space_id, group_id, schedule_json, expire_at, task_type,
        workflow_bundle_json, workflow_inputs_json, workflow_agent_id,
        runbook_id, runbook_name, runbook_version, runbook_inputs_json,
        rpa_script_id, rpa_script_name, rpa_script_version, rpa_inputs_json,
        enabled, last_run_at, next_run_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, input.name, input.prompt || null, input.cronExpr || null, input.intervalMinutes || null,
        input.conversationId || null, input.agentId || null, input.platformId || null, input.modelId || null, input.spaceId || null, input.groupId || null,
        input.schedule ? JSON.stringify(input.schedule) : null, input.expireAt || null,
        taskType,
        taskType === 'workflow' ? JSON.stringify(input.workflowBundle || null) : null,
        taskType === 'workflow' ? JSON.stringify(input.workflowInputs || {}) : null,
        taskType === 'workflow' ? input.workflowAgentId || null : null,
        taskType === 'runbook' ? input.runbookId || null : null,
        taskType === 'runbook' ? input.runbookName || null : null,
        taskType === 'runbook' ? input.runbookVersion || null : null,
        taskType === 'runbook' ? JSON.stringify(input.runbookInputs || {}) : null,
        taskType === 'rpa_script' ? input.rpaScriptId || null : null,
        taskType === 'rpa_script' ? input.rpaScriptName || null : null,
        taskType === 'rpa_script' ? input.rpaScriptVersion || null : null,
        taskType === 'rpa_script' ? JSON.stringify(input.rpaInputs || {}) : null,
        enabled ? 1 : 0, null,
        enabled && input.intervalMinutes ? now + input.intervalMinutes * 60000 : null, now, now],
    );
    await loadTasks();
    return tasks.value.find((t) => t.id === id) || rowToTask({ id, ...input });
  }

  async function updateTask(id: string, patch: Partial<ScheduledTaskInput>) {
    if (isServerMode()) {
      const r = await api.patch(`/scheduled-tasks/${id}`, patch);
      if ('error' in r) throw new Error((r as { error?: string }).error || '更新定时任务失败');
    } else {
      const adapter = getPlatformAdapter();
      const sets: string[] = [];
      const params: unknown[] = [];
      if (patch.name !== undefined) { sets.push('name = ?'); params.push(patch.name); }
      if (patch.prompt !== undefined) { sets.push('prompt = ?'); params.push(patch.prompt || null); }
      if (patch.cronExpr !== undefined) { sets.push('cron_expr = ?'); params.push(patch.cronExpr || null); }
      if (patch.intervalMinutes !== undefined) { sets.push('interval_minutes = ?'); params.push(patch.intervalMinutes || null); }
      if (patch.conversationId !== undefined) { sets.push('conversation_id = ?'); params.push(patch.conversationId || null); }
      if (patch.agentId !== undefined) { sets.push('agent_id = ?'); params.push(patch.agentId || null); }
      if (patch.platformId !== undefined) { sets.push('platform_id = ?'); params.push(patch.platformId || null); }
      if (patch.modelId !== undefined) { sets.push('model_id = ?'); params.push(patch.modelId || null); }
      if (patch.spaceId !== undefined) { sets.push('space_id = ?'); params.push(patch.spaceId || null); }
      if (patch.groupId !== undefined) { sets.push('group_id = ?'); params.push(patch.groupId || null); }
      if (patch.schedule !== undefined) { sets.push('schedule_json = ?'); params.push(patch.schedule ? JSON.stringify(patch.schedule) : null); }
      if (patch.expireAt !== undefined) { sets.push('expire_at = ?'); params.push(patch.expireAt || null); }
      if (patch.taskType !== undefined) {
        sets.push('task_type = ?');
        params.push(patch.taskType === 'workflow' ? 'workflow' : patch.taskType === 'runbook' ? 'runbook' : patch.taskType === 'rpa_script' ? 'rpa_script' : 'chat');
      }
      if (patch.workflowAgentId !== undefined) { sets.push('workflow_agent_id = ?'); params.push(patch.workflowAgentId || null); }
      if (patch.workflowBundle !== undefined) { sets.push('workflow_bundle_json = ?'); params.push(patch.workflowBundle ? JSON.stringify(patch.workflowBundle) : null); }
      if (patch.workflowInputs !== undefined) { sets.push('workflow_inputs_json = ?'); params.push(patch.workflowInputs ? JSON.stringify(patch.workflowInputs) : null); }
      if (patch.runbookId !== undefined) { sets.push('runbook_id = ?'); params.push(patch.runbookId || null); }
      if (patch.runbookName !== undefined) { sets.push('runbook_name = ?'); params.push(patch.runbookName || null); }
      if (patch.runbookVersion !== undefined) { sets.push('runbook_version = ?'); params.push(patch.runbookVersion || null); }
      if (patch.runbookInputs !== undefined) { sets.push('runbook_inputs_json = ?'); params.push(patch.runbookInputs ? JSON.stringify(patch.runbookInputs) : null); }
      if (patch.rpaScriptId !== undefined) { sets.push('rpa_script_id = ?'); params.push(patch.rpaScriptId || null); }
      if (patch.rpaScriptName !== undefined) { sets.push('rpa_script_name = ?'); params.push(patch.rpaScriptName || null); }
      if (patch.rpaScriptVersion !== undefined) { sets.push('rpa_script_version = ?'); params.push(patch.rpaScriptVersion || null); }
      if (patch.rpaInputs !== undefined) { sets.push('rpa_inputs_json = ?'); params.push(patch.rpaInputs ? JSON.stringify(patch.rpaInputs) : null); }
      if (patch.enabled !== undefined) { sets.push('enabled = ?'); params.push(patch.enabled ? 1 : 0); }
      if (sets.length === 0) return;
      sets.push('updated_at = ?'); params.push(Date.now());
      params.push(id);
      await adapter.db.exec(`UPDATE scheduled_task SET ${sets.join(', ')} WHERE id = ?`, params);
    }
    await loadTasks();
  }

  /** 删除任务（不影响已产生的会话） */
  async function deleteTask(id: string) {
    if (isServerMode()) {
      await api.delete(`/scheduled-tasks/${id}`);
    } else {
      const adapter = getPlatformAdapter();
      await adapter.db.exec('DELETE FROM scheduled_task WHERE id = ?', [id]);
    }
    await loadTasks();
  }

  /** 立即运行一次（服务端执行；本地模式无调度器，返回错误提示） */
  async function runTask(id: string): Promise<{ ok: boolean; error?: string; conversationId?: string }> {
    if (!isServerMode()) {
      return { ok: false, error: '本地模式不支持运行定时任务，请登录后使用' };
    }
    const r = await api.post<any>(`/scheduled-tasks/${id}/run`);
    if ('data' in r) {
      await loadTasks();
      return { ok: true, conversationId: (r.data as any).conversationId };
    }
    return { ok: false, error: (r as { error?: string }).error || '任务执行失败' };
  }

  return {
    tasks, loading, dialogVisible, groups,
    loadTasks, loadGroups, createTask, updateTask, deleteTask, runTask,
    createGroup, renameGroup, deleteGroup,
  };
});
