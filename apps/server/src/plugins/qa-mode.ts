import type { PluginManifest, PluginModule } from '@yan-zhi/core';
import { applyBuiltinSeed } from '../host-bridge.js';
import { createQaRouter } from '../qa/routes.js';
import { registerQaTools } from '../qa/tools.js';
import { QA_AGENT_ID, qaModeAgentDefs, qaModeScene } from '../qa/seed.js';

export const QA_MODE_ID = 'qa-mode';

export const qaModeManifest: PluginManifest = {
  id: QA_MODE_ID,
  name: '测试模式',
  version: '0.1.0',
  category: '开发',
  description: '接口、协议、性能与安全验证工作台：覆盖 HTTP/HTTPS、SSE、WebSocket、TCP/UDP 与自定义分帧，支持环境变量、确定性断言、批量运行、压测历史、扫描作业和一键渗透验证。',
  permissions: ['network'],
  contributes: {
    mode: {
      key: 'qa',
      label: '测试模式',
      desc: 'HTTP · SSE · Socket · 自定义协议 · 性能 · 安全',
      icon: 'Aim',
      route: '/qa',
      fallbackAgent: QA_AGENT_ID,
      chatPlacement: 'side',
    },
    routes: [
      { path: '/qa', name: 'qa', component: 'views/plugin/QaWorkbench.vue' },
    ],
    tools: [
      'qa_http_request',
      'qa_socket_request',
      'qa_run_checks',
    ],
  },
};

const qaModeModule: PluginModule = {
  activate(ctx) {
    applyBuiltinSeed({
      agents: qaModeAgentDefs,
      scenes: [qaModeScene],
      agentModes: { [QA_AGENT_ID]: 'qa' },
    });
    registerQaTools(ctx);
    ctx.registerBackendRoute((app: unknown) => {
      (app as { use: (handler: unknown) => void }).use(createQaRouter(ctx.storage));
    });
  },
};

export { qaModeModule };
