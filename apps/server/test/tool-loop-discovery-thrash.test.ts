// 工具发现密度熔断守门单测（B2 / D 线，2026-12-30）。
// 对应 12-29 发微信任务实测：18 次 tool_list/search/detail/activate 空转。
import { describe, expect, it } from 'vitest';
import {
  checkToolLoop,
  discoveryThrashCount,
  DISCOVERY_THRASH_LIMIT,
  DISCOVERY_WINDOW,
  FORCE_STOP_MARKER,
  toolBlockCount,
  toolBlockTotal,
} from '../src/services/tool-loop-guard.js';

describe('D 线：发现型工具调用密度熔断', () => {
  it('不同参数交替查工具目录到阈值时拦截，且不带 FORCE_STOP（只改策略不硬停）', () => {
    const task = {};
    const cycle = ['tool_list', 'tool_search', 'tool_detail', 'tool_activate'];
    let hit: string | null = null;
    for (let i = 0; i < DISCOVERY_THRASH_LIMIT + 4; i++) {
      const name = cycle[i % cycle.length];
      const out = checkToolLoop(task, name, { q: `keyword-${i}` });
      if (out) { hit = out; break; }
    }
    expect(hit).toBeTruthy();
    expect(hit!).toContain('工具发现密度过高');
    expect(hit!).not.toContain(FORCE_STOP_MARKER);
    expect(hit!).toContain('python_exec');
    // D 线不累加 A/B 线拦截计数，避免污染既有硬停语义
    expect(toolBlockCount(task, 'tool_search')).toBe(0);
    expect(toolBlockTotal(task, 'tool_search')).toBe(0);
  });

  it('正常任务（发现型调用少于阈值）完全放行', () => {
    const task = {};
    for (let i = 0; i < 6; i++) {
      expect(checkToolLoop(task, 'tool_search', { q: `q${i}` })).toBeNull();
    }
    expect(discoveryThrashCount(task)).toBe(6);
    expect(checkToolLoop(task, 'file_read', { path: 'f0' })).toBeNull();
  });

  it('有效工作穿插足够多时不误拦（密度 <50%）', () => {
    const task = {};
    for (let i = 0; i < DISCOVERY_WINDOW; i++) {
      // 每 3 次里 1 次发现 → 8/24 ≈ 33%
      const name = i % 3 === 0 ? 'tool_search' : 'file_read';
      const args = i % 3 === 0 ? { q: `q${i}` } : { path: `p${i}` };
      expect(checkToolLoop(task, name, args)).toBeNull();
    }
    expect(discoveryThrashCount(task)).toBe(8);
  });

  it('窗口滑出旧发现调用后恢复放行', () => {
    const task = {};
    // 11 次发现 + 11 次工作交替，避开 B 线连续阈值
    for (let i = 0; i < 11; i++) {
      expect(checkToolLoop(task, 'tool_search', { q: `q${i}` })).toBeNull();
      expect(checkToolLoop(task, 'file_read', { path: `p${i}` })).toBeNull();
    }
    expect(discoveryThrashCount(task)).toBe(11);
    const productive = ['file_read', 'file_write', 'cmd_exec', 'api_space_memory_read'];
    for (let i = 0; i < DISCOVERY_WINDOW; i++) {
      expect(checkToolLoop(task, productive[i % productive.length], { path: `w${i}` })).toBeNull();
    }
    expect(discoveryThrashCount(task)).toBe(0);
    expect(checkToolLoop(task, 'tool_search', { q: 'fresh' })).toBeNull();
  });
});
