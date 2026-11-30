export * from './types';
export * from './registry';
export * from './aliases';
export * from './builtin/index';
export * from './builtin/api-tools/index';
export * from './builtin/python-runtime';
export * from './builtin/python-repair';
export * from './sandbox';

import { ToolRegistry } from './registry';
import { registerBuiltInTools } from './builtin/index';
import { registerManagementTools as registerManagementToolsImpl } from './builtin/management';

/**
 * 同步注册管理工具。
 *
 * `registerManagementTools` 曾用动态 import 规避历史循环依赖，但 server 的
 * ensureToolsInitialized() 是同步入口，调用方没有 await，冷启动时会短暂出现
 * “管理工具尚未注册”的竞态。这里提供明确的同步入口，server 启动必须走这条。
 */
export function registerManagementToolsSync(
  registry: ToolRegistry,
  getDb: () => any,
  getExtraSources?: (userId?: string) => Array<{ name: string; description?: string; source: 'api' | 'builtin' | 'custom' | 'mcp' }>,
): void {
  registerManagementToolsImpl(registry, getDb, getExtraSources);
}

let _registry: ToolRegistry | null = null;

/**
 * 内置工具注册中心单例（懒初始化，首次获取时注册所有内置工具）。
 * 注：web_search / web_fetch 工具已从项目移除，联网检索与网页内容获取
 * 统一委派 pageAgent（真实浏览器 browser_get_page_content 抓取页面正文）。
 */
export function getToolRegistry(): ToolRegistry {
  if (!_registry) {
    _registry = new ToolRegistry();
    registerBuiltInTools(_registry);
  }
  return _registry;
}
