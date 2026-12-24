import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(__dirname, '../../../../..');
const view = readFileSync(resolve(__dirname, 'QaWorkbench.vue'), 'utf8');
const performance = readFileSync(resolve(__dirname, '../../components/qa/QaPerformancePanel.vue'), 'utf8');
const security = readFileSync(resolve(__dirname, '../../components/qa/QaSecurityPanel.vue'), 'utf8');
const appscan = readFileSync(resolve(__dirname, '../../components/qa/QaAppScanPanel.vue'), 'utf8');
const modes = JSON.parse(readFileSync(resolve(root, 'build/modes.catalog.json'), 'utf8'));
const plugins = JSON.parse(readFileSync(resolve(root, 'build/plugins.catalog.json'), 'utf8'));

describe('qa 测试工作台与模式接线', () => {
  it('模式、插件和生成路由一致', () => {
    expect(modes.modes.qa).toMatchObject({ label: '测试模式', route: '/qa', pluginId: 'qa-mode' });
    expect(modes.modes.qa.desktopOnly).toBeUndefined();
    expect(plugins.plugins['qa-mode']).toMatchObject({ kind: 'mode', modeKey: 'qa' });
    expect(plugins.plugins['qa-mode'].frontendViews).toEqual([
      'views/plugin/QaWorkbench.vue',
      'components/qa/**',
    ]);
    expect(plugins.plugins['qa-mode'].desktopOnly).toBeUndefined();
  });

  it('测试模式提供性能、安全渗透与 HCL AppScan 入口', () => {
    expect(view).toContain('QaPerformancePanel');
    expect(view).toContain('QaSecurityPanel');
    expect(view).toContain('QaAppScanPanel');
    expect(performance).toContain('/plugin/qa-mode/performance/run');
    expect(performance).toContain('/plugin/qa-mode/performance/runs');
    expect(security).toContain('/plugin/sec-lab/run');
    expect(security).toContain('/plugin/sec-lab/scan/jobs');
    expect(security).toContain('/plugin/sec-lab/report/export');
    expect(security).toContain("url: 'scan_url'");
    expect(security).toContain("source: 'scan_source'");
    expect(security).toContain("package: 'scan_package'");
    expect(security).toContain("self: 'scan_self'");
    expect(security).toContain('/baseline');
    expect(security).toContain('/retest');
    expect(security).toContain('severityCounts');
    expect(security).toContain('/plugin/sec-lab/scan/prepare-active');
    expect(security).toContain('activeChecks');
    expect(security).toContain('SQL 注入');
    expect(security).toContain('JWT');
    expect(security).toContain('一次性主动授权');
    expect(security).toContain('一键渗透验证');
    expect(security).toContain('渗透测试');
    expect(appscan).toContain('/plugin/qa-mode/appscan/status');
    expect(appscan).toContain('/plugin/qa-mode/appscan/run');
    expect(appscan).toContain('原生安全扫描');
    expect(view).toContain('@open-security');
  });

  it('工作台覆盖 HTTP/WS/TCP/UDP、断言、环境变量与运行记录', () => {
    expect(view).toContain("const protocols: QaProtocol[] = ['http', 'sse', 'ws', 'tcp', 'udp', 'custom']");
    expect(view).toContain('/plugin/qa-mode/bootstrap');
    expect(view).toContain('/plugin/qa-mode/execute');
    expect(view).toContain('/plugin/qa-mode/execute-stream');
    expect(view).toContain('/plugin/qa-mode/execute-suite');
    expect(view).toContain('/plugin/qa-mode/import/curl');
    expect(view).toContain('/plugin/qa-mode/import/openapi');
    expect(view).toContain('/plugin/qa-mode/environments');
    expect(view).toContain('status-equals');
    expect(view).toContain('message-count-at-least');
    expect(view).toContain('hex-contains');
    expect(view).toContain('U32LE 长度前缀');
    expect(view).toContain('连接并读取');
    expect(view).toContain('字段拼接');
    expect(view).toContain('CRC16 Modbus');
    expect(view).toContain("viewMode = 'raw'");
    expect(view).toContain('未配置断言时，成功发送只记为“已完成”');
    expect(view).toContain('本机运行时');
    expect(view).toContain('<ChatMessageList');
    expect(view).toContain('<ChatInputArea');
    expect(view).toContain('qa-mobile-nav');
    expect(view).toContain('mobileDebugPane');
    expect(view).not.toContain('new WebSocket');
  });
});
