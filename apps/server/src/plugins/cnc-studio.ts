/**
 * 数控工作室（Pro / 桌面与 Web）。
 *
 * 能力分两层：
 *  · 建模与打印前检查原型：参数化网格、检查、估算、STL/项目导出；
 *  · 设备中心：OctoPrint / Moonraker / PrusaLink / GRBL 串口 / Bambu Connect
 *    官方 URL 交接 / 本地制造包出口。启动类动作必须显式 confirm，托管网络版禁用直连。
 */
import type { PluginManifest, PluginModule } from '@yan-zhi/core';
import { applyBuiltinSeed } from '../host-bridge.js';
import { ensureCncDeviceTable } from './cnc-studio/device-store.js';
import { createCncStudioRouter, stopCncStudioDevices } from './cnc-studio/routes.js';
import { cncStudioScene } from './cnc-studio/seed.js';
import { THREEMF_TOOLS } from './cnc-studio/threemf-tools.js';

export const CNC_STUDIO_ID = 'cnc-studio';

export const cncStudioManifest: PluginManifest = {
  id: CNC_STUDIO_ID,
  name: '数控工作室',
  version: '0.2.0',
  category: '制造',
  description: '3D 打印建模与设备中心：参数化模板、自由建模、OCCT 精确零件、打印前检查、STL/项目导出、3MF 网格检查/修复/孔径调整，以及 OctoPrint、Moonraker、PrusaLink、GRBL、Bambu Connect 和本地制造包适配。',
  permissions: ['network', 'fs'],
  contributes: {
    mode: {
      key: 'cnc-studio',
      label: '数控工作室',
      desc: '模板 · 自由建模 · 精确零件 · 打印前检查 · STL',
      icon: 'Box',
      route: '/cnc-studio',
      fallbackAgent: 'a_builtin_design_agent',
      chatPlacement: 'side',
    },
    routes: [
      { path: '/cnc-studio', name: 'cnc-studio', component: 'views/CncStudioWorkbench.vue' },
    ],
  },
};

const cncStudioModule: PluginModule = {
  activate(ctx) {
    ensureCncDeviceTable();
    applyBuiltinSeed({ scenes: [cncStudioScene] });
    for (const tool of THREEMF_TOOLS) ctx.registerTool(tool);
    ctx.registerBackendRoute((app: unknown) => {
      (app as { use: (handler: unknown) => void }).use(createCncStudioRouter());
    });
  },
  async deactivate() {
    await stopCncStudioDevices();
  },
};

export { cncStudioModule };
