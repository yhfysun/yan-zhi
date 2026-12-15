import { defineStore } from 'pinia';
import { ref } from 'vue';
import type { TaskBudgetConfig } from '@yan-zhi/shared';
import { api } from '../api/client';

/**
 * 任务预算自动停（开关化，2026-12-15）。
 *
 * - `globalConfig`：设置页的**全局默认**（app_config key `task_budget`）。默认 autoStop=false。
 * - `sessionOverride`：**当前会话**的临时覆盖（对话页顶部按钮），按 conversationId 存。null = 跟随。
 *
 * 主循环每轮现读三层合并（session > agent > global > 默认），故本 store 只做两件事：
 * ① 拉/存全局配置；② 暂存会话开关，发送时由 useChat 注入 params.taskBudget。
 */
export const useTaskBudgetStore = defineStore('taskBudget', () => {
  const globalConfig = ref<TaskBudgetConfig | null>(null);
  const sessionOverride = ref<Record<string, Partial<TaskBudgetConfig> | null>>({});

  async function loadGlobal(): Promise<void> {
    try {
      const r = await api.get<any>('/cost-budget/task-budget');
      globalConfig.value = ('data' in r ? r.data : r) as TaskBudgetConfig;
    } catch {
      globalConfig.value = null; // 读不到 → 设置页显示默认，不阻塞
    }
  }

  async function saveGlobal(cfg: Partial<TaskBudgetConfig>): Promise<boolean> {
    try {
      const r = await api.put<any>('/cost-budget/task-budget', cfg);
      globalConfig.value = ('data' in r ? r.data : r) as TaskBudgetConfig;
      return true;
    } catch {
      return false;
    }
  }

  /** 取某会话当前生效的会话级覆盖，注入发送参数（无覆盖返回 undefined，让后端按 agent/global/默认回落） */
  function overrideFor(convId: string | undefined): Partial<TaskBudgetConfig> | undefined {
    if (!convId) return undefined;
    const o = sessionOverride.value[convId];
    return o ? o : undefined;
  }

  /** 设置本会话预算金额（¥）；传 0 或 null = 取消会话覆盖（跟随智能体/全局/默认） */
  function setSessionBudget(convId: string | undefined, maxCostCny: number | null): void {
    if (!convId) return;
    if (maxCostCny == null || !(maxCostCny > 0)) {
      const cur = sessionOverride.value[convId];
      if (!cur) return;
      const { maxCostCny: _drop, ...rest } = cur;
      sessionOverride.value[convId] = Object.keys(rest).length ? rest : null;
      return;
    }
    sessionOverride.value[convId] = { ...(sessionOverride.value[convId] ?? {}), maxCostCny };
  }

  /** 本会话预算按钮应显示/回填的金额：会话覆盖优先，否则全局，否则 0（=不停）。 */
  function effectiveSessionBudget(convId: string | undefined): number {
    const o = convId ? sessionOverride.value[convId] : null;
    if (o && typeof o.maxCostCny === 'number' && o.maxCostCny > 0) return o.maxCostCny;
    return globalConfig.value?.maxCostCny ?? 0;
  }

  return {
    globalConfig, sessionOverride,
    loadGlobal, saveGlobal, overrideFor, setSessionBudget, effectiveSessionBudget,
  };
});
