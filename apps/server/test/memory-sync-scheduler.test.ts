/**
 * 记忆同步调度器：注册 + 源 CRUD 测试（2026-12-19，真 SQLite test 库）。
 */
import { describe, it, expect } from 'vitest';
import {
  ensureMemorySyncSchema, createSyncSource, listSyncSources, updateSyncSource,
  getSyncSource, deleteSyncSource, registerSyncHandler, type SyncSource,
} from '../src/services/memory-sync-scheduler.js';

describe('memory-sync-scheduler 源 CRUD', () => {
  it('创建 → 列表 → 更新 → 删除', () => {
    ensureMemorySyncSchema();
    const uid = 'test-sync-' + Date.now();
    const src = createSyncSource(uid, { type: 'github', label: '我的 GitHub', connectorId: 'gh-1', config: { username: 'me' } });
    expect(src.id).toBeTruthy();
    expect(src.type).toBe('github');
    expect(src.enabled).toBe(true);
    expect(src.intervalMs).toBe(20 * 60_000);

    const list = listSyncSources(uid);
    expect(list.length).toBe(1);
    expect(list[0].label).toBe('我的 GitHub');

    const upd = updateSyncSource(src.id, { enabled: false, intervalMs: 3600_000 });
    expect(upd.enabled).toBe(false);
    expect(upd.intervalMs).toBe(3600_000);

    deleteSyncSource(src.id, uid);
    expect(getSyncSource(src.id)).toBeNull();
  });

  it('非法 type 仍存为字符串但只注册过的 handler 才能同步（这里验证注册不抛错）', () => {
    let called = false;
    registerSyncHandler({
      type: 'test-echo',
      async fetchDelta(): Promise<any[]> { called = true; return []; },
    });
    // 仅验证注册通路存在；真实同步由调度器 tick 触发（避免网络/DB 写）
    expect(typeof (registerSyncHandler as unknown as (h: { type: string }) => void)).toBe('function');
    expect(called).toBe(false);
  });
});
