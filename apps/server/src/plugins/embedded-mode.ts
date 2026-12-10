/**
 * 嵌入式开发模式插件（mode-pluginization，与 dev-mode 同构的纯视图模式）。
 *
 * P0 只贡献两样：
 *  · `contributes.mode`：embedded 的 label/icon/route（前端运行时合并进 mode store）；
 *  · `contributes.routes`：/embedded 路由（组件由构建期 MODE_VIEW_LOADERS / PLUGIN_VIEW_LOADERS 解析）。
 *
 * ★ 为什么没有后端接口：P0 的串口、模拟设备、判分、证据全部在共享层
 *   `@yan-zhi/shared/embedded`（纯逻辑，前端直接跑 SerialSession），不需要服务端
 *   持有串口会话。真实串口 / 工具链探测 / 编译烧录属 P1，届时再在本插件加
 *   `/api/embedded/*` 协调器接口（命令白名单、烧录确认、证据落盘）。
 *
 * ★ 桌面专属：desktopOnly=true，移动端不注册（移动端只保留课程与模拟实验本身）。
 */
import type { PluginManifest, PluginModule } from '@yan-zhi/core';

export const EMBEDDED_MODE_ID = 'embedded-mode';

export const embeddedModeManifest: PluginManifest = {
  id: EMBEDDED_MODE_ID,
  name: '嵌入式开发模式',
  version: '0.1.0',
  category: '操作',
  description:
    '嵌入式工作台：板卡模板、应用内虚拟串口、模拟设备、协议帧解析与实验证据回写。「嵌入式开发模式」入口打开 /embedded（桌面端）。',
  contributes: {
    mode: {
      key: 'embedded',
      label: '嵌入式开发模式',
      icon: 'Cpu',
      desc: '板卡 · 编译烧录 · 串口调试 · 实验证据',
      route: '/embedded',
      desktopOnly: true,
      chatPlacement: 'side',
    },
    routes: [
      { path: '/embedded', name: 'embedded', component: 'views/EmbeddedWorkbench.vue' },
    ],
  },
};

const embeddedModeModule: PluginModule = {
  activate() {
    /* 纯声明式：模式与路由都来自 manifest.contributes，P0 无后端注册。 */
  },
};

export { embeddedModeModule };
