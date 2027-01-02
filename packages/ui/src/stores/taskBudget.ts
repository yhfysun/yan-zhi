/**
 * 旧插件 bundle 兼容宿主模块（2027-01-02）
 *
 * 背景：内置插件前端产物（apps/server/plugins/builtin 下各插件的 frontend，2026-12-31 构建）
 * 通过 `yz://shared/host/stores/taskBudget.mjs` 引用宿主的 `stores/taskBudget`；
 * 96e167f4 删除了真实 store，但插件 bundle 尚未重建 → 装载时抛
 * `[yz-shim] 宿主模块未登记: stores/taskBudget`，导致全部模式插件前端加载失败、
 * 模式路由落「没有这个页面」兜底。
 *
 * 这里保留一份**不请求后端、不复活自动停功能**的空壳实现，让旧 bundle 的调用安全通过；
 * 重建插件前端产物后可移除本文件（同步检查 build-plugins.mjs 与 host-shims）。
 */
import { defineStore } from 'pinia';
import { ref } from 'vue';

interface TaskBudgetConfig {
  enabled?: boolean;
  maxCostCny?: number;
  autoStop?: boolean;
}

export const useTaskBudgetStore = defineStore('taskBudget', () => {
  const globalConfig = ref<TaskBudgetConfig | null>(null);
  const sessionOverride = ref<Record<string, Partial<TaskBudgetConfig> | null>>({});

  /** 兼容旧接口：当前版本已移除预算自动停，不再请求后端 */
  async function loadGlobal(): Promise<void> {
    globalConfig.value = null;
  }

  async function saveGlobal(_cfg: Partial<TaskBudgetConfig>): Promise<boolean> {
    return false;
  }

  function overrideFor(convId: string | undefined): Partial<TaskBudgetConfig> | undefined {
    if (!convId) return undefined;
    return sessionOverride.value[convId] ?? undefined;
  }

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
