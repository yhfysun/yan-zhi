import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (path: string) => readFileSync(resolve(__dirname, path), 'utf8');

describe('电脑资源监控 · 进程归因入口', () => {
  it('图表点击与时间线事件共用同一时刻查询', () => {
    const chart = read('../components/chat/DataChart.vue');
    const monitor = read('./SystemMonitor.vue');
    expect(chart).toContain("emit('point-click'");
    expect(monitor).toContain('@point-click="onChartPointClick"');
    expect(monitor).toContain('@click="selectMoment(event.sampledAt)"');
    expect(monitor).toContain('/system-admin/pressure/processes?at=');
    expect(monitor).toContain('当时最忙的进程');
    expect(monitor).toContain('言智主进程');
  });
});
