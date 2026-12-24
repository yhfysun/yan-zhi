import { afterEach, describe, expect, it } from 'vitest';
import { db } from '../src/db.js';
import {
  listNearestProcessSnapshot,
  parseProcessClockSeconds,
  parseUnixProcesses,
  parseWindowsProcesses,
  rankProcessUsage,
  recordProcessAttribution,
} from '../src/services/system-process-attribution.js';

const inserted: number[] = [];

afterEach(() => {
  for (const ts of inserted.splice(0)) {
    try {
      db.prepare('DELETE FROM system_process_sample WHERE sampled_at = ?').run(ts);
    } catch { /* 首次未建表 */ }
  }
});

describe('system process attribution', () => {
  it('解析 Windows 与 Unix 进程列表', () => {
    expect(parseWindowsProcesses(JSON.stringify([
      { pid: 101, name: 'ffmpeg', cpu: 12.5, memory: 256 * 1024 * 1024 },
      { pid: 102, name: 'chrome', cpu: 1.2, memory: 512 * 1024 * 1024 },
    ]))).toEqual([
      { pid: 101, name: 'ffmpeg', cpuSeconds: 12.5, memoryBytes: 256 * 1024 * 1024 },
      { pid: 102, name: 'chrome', cpuSeconds: 1.2, memoryBytes: 512 * 1024 * 1024 },
    ]);
    expect(parseProcessClockSeconds('1-02:03:04')).toBe(93_784);
    expect(parseUnixProcesses(' 101 00:10 2048 ffmpeg\n 102 01:02:03 4096 code helper\n')).toEqual([
      { pid: 101, name: 'ffmpeg', cpuSeconds: 10, memoryBytes: 2 * 1024 * 1024 },
      { pid: 102, name: 'code helper', cpuSeconds: 3723, memoryBytes: 4 * 1024 * 1024 },
    ]);
  });

  it('按两次累计 CPU 时间差归一化排序，并标出言智主进程', () => {
    const ranked = rankProcessUsage(
      [
        { pid: 100, name: 'ffmpeg', cpuSeconds: 14, memoryBytes: 400 },
        { pid: 200, name: 'chrome', cpuSeconds: 11, memoryBytes: 900 },
        { pid: 300, name: 'node', cpuSeconds: 13, memoryBytes: 200 },
      ],
      new Map([[100, 10], [200, 10], [300, 13]]),
      2_000,
      4,
      300,
      2,
    );
    expect(ranked).toHaveLength(2);
    expect(ranked[0]).toMatchObject({ pid: 100, name: 'ffmpeg', cpuPct: 50, self: false });
    expect(ranked[1]).toMatchObject({ pid: 200, name: 'chrome', cpuPct: 12.5, self: false });

    const withSelf = rankProcessUsage(
      [{ pid: 300, name: 'node', cpuSeconds: 15, memoryBytes: 200 }],
      new Map([[300, 13]]),
      2_000,
      4,
      300,
    );
    expect(withSelf[0]).toMatchObject({ pid: 300, self: true, cpuPct: 25 });
  });

  it('保存快照并按点击时刻找最近记录', () => {
    const now = Date.now();
    const older = now - 80_000;
    const nearest = now - 2_000;
    inserted.push(older, nearest);
    recordProcessAttribution({
      sampledAt: older,
      level: 'normal',
      systemCpuPct: 18,
      memoryUsedRatio: 0.42,
      processes: [{ pid: 1, name: 'old', cpuPct: 1, memoryBytes: 10, self: false }],
    });
    recordProcessAttribution({
      sampledAt: nearest,
      level: 'critical',
      systemCpuPct: 97,
      memoryUsedRatio: 0.91,
      processes: [{ pid: 101, name: 'ffmpeg', cpuPct: 73.5, memoryBytes: 300, self: false }],
    });

    const found = listNearestProcessSnapshot(now, 90_000);
    expect(found?.snapshot.sampledAt).toBe(nearest);
    expect(found?.distanceMs).toBe(2_000);
    expect(found?.snapshot.level).toBe('critical');
    expect(found?.snapshot.processes[0]).toMatchObject({ name: 'ffmpeg', cpuPct: 73.5 });
  });
});
