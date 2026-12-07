/**
 * 插件前端运行时装载器（mode-pluginization）。
 *
 * 插件前端 bundle 的物理来源：
 *  · Electron：yz://plugin/<id>/<entry>（main.cjs protocol.handle 定位 builtin/installed 插件目录）
 *  · Web：     <API_BASE>/plugin-assets/<id>/<entry>（express 静态；P0 仅预留，服务端插件目录
 *              静态服务在 P1 随试点补齐）
 *
 * 装载契约（插件前端 bundle 默认导出，P1 试点定稿）：
 *   export default { views?: Record<string, Component>, install?(host: YzHostBridge): void }
 *
 * 失败兜底：任何装载错误都吞掉并返回 undefined —— 调用方走 RouteFallback，绝不黑屏；
 * 办公模式（基座视图）不走本装载器，永不依赖远程模块。
 */
import type { PluginManifest } from '@yan-zhi/core';
import { API_BASE, LOCAL_API_BASE, withMediaAuthQuery } from './api/client';
import { waitForPluginHostModules } from './plugin-host-bridge';

/** 是否 Electron 渲染层（desktop 入口注入的 electronAPI） */
export function isElectronHost(): boolean {
  return typeof window !== 'undefined' && !!(window as { electronAPI?: unknown }).electronAPI;
}

/** 插件前端 bundle 的共享依赖 shim 依赖宿主桥，未就绪时不能提前 import。 */
export function isPluginHostBridgeReady(): boolean {
  return typeof window !== 'undefined' && !!window.__YZ_HOST__;
}

/**
 * 插件包内资源地址。
 *  · Electron file:// 页面：走 yz://，离线包内直读；
 *  · Electron dev（http://localhost:1420）：走本机后端 HTTP —— Chromium 不允许
 *    http(s) 页面跨源动态 import 自定义 yz:// 模块（CSP 放行后仍会报 CORS）；
 *  · Web / Capacitor：走当前生效的 API_BASE。
 */
export function pluginFrontendUrl(pluginId: string, entry: string): string {
  const clean = entry.replace(/^\.?\//, '');
  if (isElectronHost() && typeof window !== 'undefined' && window.location.protocol === 'file:') {
    return `yz://plugin/${pluginId}/${clean}`;
  }
  const base = isElectronHost() ? LOCAL_API_BASE : API_BASE;
  return withMediaAuthQuery(`${base}/plugin-assets/${pluginId}/${clean}`);
}

/** manifest 声明的前端入口：优先 contributes.mode.entry，回落 ui.entry（新形态对象） */
export function resolvePluginFrontendEntry(manifest: PluginManifest): string | undefined {
  const modeEntry = manifest.contributes?.mode?.entry;
  if (modeEntry) return modeEntry;
  const ui = manifest.ui;
  if (typeof ui === 'object' && ui !== null && typeof ui.entry === 'string') return ui.entry;
  return undefined;
}

const loaded = new Map<string, Promise<unknown> | undefined>();

/** 装载插件前端模块（带缓存与失败兜底）。返回 undefined = 装载失败，调用方降级。 */
export async function loadPluginFrontend(pluginId: string, entry: string): Promise<unknown | undefined> {
  // 没挂桥时 bundle 里的 shared/*.mjs 会立即抛错。返回 undefined 让路由走内置组件，
  // 不缓存这次结果；后续入口补挂桥或重试时仍可正常加载。
  if (!isPluginHostBridgeReady()) return undefined;
  await waitForPluginHostModules();
  const key = `${pluginId}#${entry}`;
  const cached = loaded.get(key);
  if (cached) return cached;
  const pending = (async () => {
    const url = pluginFrontendUrl(pluginId, entry);
    try {
      return await import(/* @vite-ignore */ url);
    } catch (e) {
      console.warn(`[plugin-runtime] 装载插件前端失败: ${pluginId} ${entry}`, e);
      loaded.delete(key); // 失败不缓存，下次（如插件重装后）可重试
      return undefined;
    }
  })();
  loaded.set(key, pending);
  return pending;
}

/** 插件更新/卸载后清除缓存（P1 起由插件 store 的变更回调调用） */
export function invalidatePluginFrontendCache(pluginId?: string): void {
  if (!pluginId) {
    loaded.clear();
    return;
  }
  for (const key of [...loaded.keys()]) {
    if (key.startsWith(`${pluginId}#`)) loaded.delete(key);
  }
}

/** 插件前端 bundle 的默认导出契约（build-plugins.mjs 的 buildFrontend 产物） */
export interface PluginFrontendBundle {
  views?: Record<string, unknown>;
  install?: (host: unknown) => void;
}

/**
 * 从插件前端 bundle 取一个视图组件（P4 前端 bundle 化）。
 *
 * 契约：`<pkg>/frontend/index.mjs` 默认导出 `{ views: { 'views/ClipWorkbench.vue': 组件 } }`，
 * key 与 manifest `contributes.routes[].component` 完全一致。
 * 返回 undefined = 没这个视图或装载失败 —— 调用方回落到构建期装载表（不黑屏）。
 */
export async function loadPluginView(
  pluginId: string,
  entry: string | undefined,
  componentPath: string,
): Promise<unknown | undefined> {
  if (!entry) return undefined;
  const mod = (await loadPluginFrontend(pluginId, entry)) as PluginFrontendBundle | undefined;
  const view = mod?.views?.[componentPath];
  if (!view) return undefined;
  injectPluginCss(pluginId);
  return view;
}

/** 插件 bundle 的样式只注入一次（vite lib 产物：frontend/index.css） */
function injectPluginCss(pluginId: string): void {
  if (typeof document === 'undefined') return;
  const id = `yz-plugin-css-${pluginId}`;
  if (document.getElementById(id)) return;
  const link = document.createElement('link');
  link.id = id;
  link.rel = 'stylesheet';
  link.href = pluginFrontendUrl(pluginId, 'frontend/index.css');
  document.head.appendChild(link);
}
