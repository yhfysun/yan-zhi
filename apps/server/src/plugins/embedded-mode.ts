/**
 * 嵌入式开发模式插件（mode-pluginization）。
 *
 * · `contributes.mode`：embedded 的 label/icon/route（前端运行时合并进 mode store）；
 * · `contributes.routes`：/embedded 路由（组件由构建期 MODE_VIEW_LOADERS / PLUGIN_VIEW_LOADERS 解析）。
 *
 * P0：串口 / 模拟设备 / 判分 / 证据全部在共享层 `@yan-zhi/shared/embedded`（纯逻辑，前端直接跑
 *   SerialSession），无后端接口。
 * P1/P2：新增后端协调器（`./embedded-mode/routes.ts`，挂载于 /api/plugin/embedded-mode）——
 *   真实串口枚举/收发（serialport 可选原生依赖）、TCP 远程桥、工具链探测/编译/烧录
 *   （命令白名单 + execFile 无 shell + 烧录显式确认）、证据与操作日志落库。
 *   安全边界（方案 §九）：前端不直接读写串口、不执行任意命令，一切经协调器；同端口单写者；
 *   证据只存摘要，完整串口日志不进库。
 *
 * ★ 桌面专属：desktopOnly=true，移动端不注册（移动端只保留课程与模拟实验本身）。
 */
import type { PluginManifest, PluginModule } from '@yan-zhi/core';
import { createEmbeddedRouter, closeAllBridges } from './embedded-mode/routes.js';

export const EMBEDDED_MODE_ID = 'embedded-mode';

export const embeddedModeManifest: PluginManifest = {
  id: EMBEDDED_MODE_ID,
  name: '嵌入式开发模式',
  version: '0.2.0',
  category: '操作',
  description:
    '嵌入式工作台：板卡模板、应用内虚拟串口、模拟设备、协议帧解析与实验证据回写；P1 起支持真实串口（ESP32-S3 / Uno / STC89C52）、工具链探测编译烧录与 TCP 远程实验台。入口打开 /embedded（桌面端）。',
  permissions: ['fs', 'network'],
  contributes: {
    mode: {
      key: 'embedded',
      label: '嵌入式开发模式',
      icon: 'Cpu',
      desc: '板卡 · 编译烧录 · 串口调试 · 协议曲线 · 实验证据',
      route: '/embedded',
      desktopOnly: true,
      fallbackAgent: 'a_builtin_code_agent',
      chatPlacement: 'side',
    },
    routes: [
      { path: '/embedded', name: 'embedded', component: 'views/EmbeddedWorkbench.vue' },
    ],
  },
};

const embeddedModeModule: PluginModule = {
  activate(ctx) {
    // 真实串口 / 工具链 / 证据后端协调器（相对路径，运行时挂载于 /api/plugin/embedded-mode）。
    ctx.registerBackendRoute((app: unknown) => {
      (app as { use: (handler: unknown) => void }).use(createEmbeddedRouter());
    });
  },
  async deactivate() {
    // 退出/停用：释放全部真实串口/TCP 会话与端口锁，不残留占用。
    await closeAllBridges();
  },
};

export { embeddedModeModule };
