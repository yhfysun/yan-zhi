/**
 * 桌面专业软件适配器。
 *
 * 以受控、无 shell 的真实命令行调用 Inkscape 与 Blender：
 * 后端探测、SVG 查询/导出、Blender 场景检查/静帧渲染/GLB 导出。
 * 不自动安装软件，不接 CLI-Hub 安装器，不把缺失后端伪装成成功。
 */
import type { PluginManifest, PluginModule } from '@yan-zhi/core';
import { createDesktopAppAdaptersRouter } from './desktop-app-adapters/routes.js';
import { DESKTOP_APP_ADAPTER_TOOL_NAMES, buildDesktopAppAdapterTools } from './desktop-app-adapters/tools.js';

export const DESKTOP_APP_ADAPTERS_ID = 'desktop-app-adapters';

export const desktopAppAdaptersManifest: PluginManifest = {
  id: DESKTOP_APP_ADAPTERS_ID,
  name: '桌面专业软件适配器',
  version: '0.1.0',
  category: '功能',
  description: '通过本机真实 Inkscape 与 Blender 无头接口查询 SVG、导出矢量/位图、检查 .blend、渲染静帧和导出 GLB；不自动安装软件。',
  permissions: ['fs', 'shell'],
  contributes: {
    tools: [...DESKTOP_APP_ADAPTER_TOOL_NAMES],
  },
};

export const desktopAppAdaptersModule: PluginModule = {
  activate(ctx) {
    for (const tool of buildDesktopAppAdapterTools()) ctx.registerTool(tool);
    ctx.registerBackendRoute((app: unknown) => {
      (app as { use: (handler: unknown) => void }).use(createDesktopAppAdaptersRouter());
    });
  },
};
