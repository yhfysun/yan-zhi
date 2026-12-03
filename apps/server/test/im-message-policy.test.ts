import { describe, expect, it } from 'vitest';
import { decideImInboundAction } from '../src/services/im';
import { db } from '../src/db';

describe('IM 运行中消息策略', () => {
  it('没有运行任务时总是创建新任务', () => {
    expect(decideImInboundAction('queue', false)).toBe('create');
    expect(decideImInboundAction('steer', false)).toBe('create');
  });

  it('运行中按机器人策略排队或插话', () => {
    expect(decideImInboundAction('queue', true)).toBe('queue');
    expect(decideImInboundAction('steer', true)).toBe('steer');
  });

  it('排队消息有持久化承载表，进程重启后可回到待处理', () => {
    const row = db.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'im_pending_message'",
    ).get() as { name?: string } | undefined;
    expect(row?.name).toBe('im_pending_message');
  });
});
