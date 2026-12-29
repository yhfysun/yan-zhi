/**
 * 电子工坊（Pro / 桌面专属）。
 *
 * 首版把打板、机器人和懒人开关放在同一 Pro 模式：
 * · 打板：器件布局、网络表、DRC、BOM 与原型 Gerber/钻孔导出；
 * · 机器人：动作编排、行为仿真、ESP32/Arduino 固件与 BOM；
 * · 懒人开关：状态仿真、断电恢复、安全边界与 ESPHome YAML。
 *
 * 所有输出都需要 KiCad/DFM、真机固件或现场电气人员复核，不把原型文件冒充量产/物理验证。
 */
import type { PluginManifest, PluginModule } from '@yan-zhi/core';
import { applyBuiltinSeed } from '../host-bridge.js';
import { electronicsStudioScene } from './electronics-studio/seed.js';

export const ELECTRONICS_STUDIO_ID = 'electronics-studio';

export const electronicsStudioManifest: PluginManifest = {
  id: ELECTRONICS_STUDIO_ID,
  name: '电子工坊',
  version: '0.1.0',
  category: '制造',
  description: '自由原理图、电气规则与 AI 复核、PCB 布局、机器人和懒人开关：网表/ERC、原型 Gerber/BOM、行为仿真与固件、ESPHome YAML 与安全边界。',
  contributes: {
    mode: {
      key: 'electronics-studio',
      label: '电子工坊',
      desc: '自由原理图 · ERC / AI 复核 · PCB · 机器人与固件',
      icon: 'Cpu',
      route: '/electronics-studio',
      desktopOnly: true,
      fallbackAgent: 'a_builtin_code_agent',
      chatPlacement: 'side',
    },
    routes: [
      { path: '/electronics-studio', name: 'electronics-studio', component: 'views/ElectronicsWorkbench.vue' },
    ],
  },
};

const electronicsStudioModule: PluginModule = {
  activate() {
    applyBuiltinSeed({ scenes: [electronicsStudioScene] });
  },
};

export { electronicsStudioModule };
