import { afterEach, describe, expect, it } from 'vitest';
import { getToolRegistry } from '@yan-zhi/core';
import { hostedToolHardDenyReason } from '../src/execution-profile.js';
import { classifyToolAction } from '../src/tool-permission.js';
import {
  registerSystemMonitorTools,
  SYSTEM_MONITOR_TOOL_NAMES,
} from '../src/services/system-monitor-tools.js';

afterEach(() => {
  const registry = getToolRegistry();
  for (const name of SYSTEM_MONITOR_TOOL_NAMES) registry.unregister(name);
});

describe('只读电脑资源工具', () => {
  it('注册两个只读工具，并禁止网络版读取服务器宿主机历史', () => {
    registerSystemMonitorTools();
    const registry = getToolRegistry();
    for (const name of SYSTEM_MONITOR_TOOL_NAMES) {
      expect(registry.has(name), name).toBe(true);
      expect(classifyToolAction(name), name).toBe('read');
      expect(hostedToolHardDenyReason(name, 'hosted_network')).toContain(name);
    }
  });

  it('网络版即使直接调用也拒绝返回数据', async () => {
    registerSystemMonitorTools();
    const tool = getToolRegistry().get('system_monitor_overview');
    expect(tool).toBeTruthy();
    const res = await tool!.execute({ range: '1h' }, { executionProfile: 'hosted_network' });
    expect(res.isError).toBe(true);
    expect(res.content[0]?.text).toContain('只在本机可用');
  });
});
