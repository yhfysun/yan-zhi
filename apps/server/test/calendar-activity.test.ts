// 日历「按任务分类」活动聚合守门：分类顺序、粒度裁剪、用户隔离、学习合并。
import { describe, expect, it, vi } from 'vitest';

const dbMock = vi.hoisted(() => ({ prepare: vi.fn() }));
vi.mock('../src/db.js', () => ({ db: dbMock }));

import {
  clipText, collectCalendarActivity, dayKey, groupActivitiesByDay,
  MAX_GROUPS_PER_DAY, MAX_ITEMS_PER_DAY, MAX_ITEMS_PER_GROUP,
} from '../src/calendar/activity.js';
import type { RawActivity } from '../src/calendar/activity.js';

const NOW = new Date(2026, 11, 26, 10, 0).getTime();
const raw = (over: Partial<RawActivity> = {}): RawActivity => ({
  day: '2026-12-26', category: 'task:novel_rewrite', label: '小说改写',
  title: '第4章改写', time: NOW, ref: { type: 'conversation', id: 'c1' },
  ...over,
});

describe('calendar/activity · 按任务分类聚合', () => {
  it('同一任务分类下的多条会话/产物归入同组，不按会话平铺', () => {
    const out = groupActivitiesByDay([
      raw({ title: '第4章改写', ref: { type: 'conversation', id: 'c1' } }),
      raw({ title: '一致性检查', time: NOW + 60000, ref: { type: 'conversation', id: 'c2' } }),
      raw({ title: '交付：第4章.md', time: NOW + 120000, ref: { type: 'file', id: 'f1' } }),
      raw({ category: 'schedule', label: '日程安排', title: '产品评审', ref: { type: 'calendar-event', id: 'e1' } }),
    ]);
    const day = out['2026-12-26'];
    expect(day.total).toBe(4);
    expect(day.groups.map((g) => g.label)).toEqual(['日程安排', '小说改写']);
    const novel = day.groups[1];
    expect(novel.count).toBe(3);
    expect(novel.items.map((i) => i.title)).toEqual(['第4章改写', '一致性检查', '交付：第4章.md']);
  });

  it('每组与每天都有条数上限，避免 hover 气泡被刷屏', () => {
    const many = Array.from({ length: 30 }, (_, i) =>
      raw({ title: `任务${i}`, time: NOW + i * 1000, ref: { type: 'conversation', id: 'c' + i } }));
    for (let g = 0; g < 12; g++) {
      many.push(raw({ category: `task:t${g}`, label: `类型${g}`, title: `条目${g}`, ref: { type: 'conversation', id: `x${g}` } }));
    }
    const day = groupActivitiesByDay(many)['2026-12-26'];
    expect(day.groups.length).toBeLessThanOrEqual(MAX_GROUPS_PER_DAY);
    expect(day.groups[0].items.length).toBeLessThanOrEqual(MAX_ITEMS_PER_GROUP);
    expect(day.groups.reduce((n, g) => n + g.items.length, 0)).toBeLessThanOrEqual(MAX_ITEMS_PER_DAY);
    expect(day.total).toBe(42); // 总数保留，供「另有 N 项」展示
  });

  it('dayKey 与前端本地日键一致，clipText 收敛超长标题', () => {
    expect(dayKey(NOW)).toBe('2026-12-26');
    expect(clipText('  多行\n标题  ')).toBe('多行 标题');
    expect(clipText('x'.repeat(100), 10).length).toBe(10);
  });

  it('collectCalendarActivity 按 uid 隔离，并把 conversation.task_type 映射为任务分类名', () => {
    const seenUid: string[] = [];
    dbMock.prepare.mockImplementation((sql: string) => ({
      all: (...args: any[]) => {
        if (sql.includes('FROM task_type')) return [{ key: 'novel_rewrite', label: '小说改写' }];
        if (sql.includes('FROM conversation') && !sql.includes('conversation_file')) {
          seenUid.push(args[0]);
          return args[0] === 'u1'
            ? [{ id: 'c1', title: '第4章改写', task_type: 'novel_rewrite', created_at: NOW, updated_at: NOW, deleted_at: null }]
            : [{ id: 'c9', title: '别人的会话', task_type: 'novel_rewrite', created_at: NOW, updated_at: NOW, deleted_at: null }];
        }
        return [];
      },
    }));
    const out = collectCalendarActivity('u1', NOW - 86400000, NOW + 86400000);
    expect(seenUid).toContain('u1');
    expect(seenUid.every((u) => u === 'u1')).toBe(true);
    const groups = out['2026-12-26']?.groups || [];
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ category: 'task:novel_rewrite', label: '小说改写', count: 1 });
    expect(groups[0].items[0].title).toBe('第4章改写');
    expect(JSON.stringify(out)).not.toContain('别人的会话');
  });

  it('学习按科目/模式合并计数，不列每个单词', () => {
    dbMock.prepare.mockImplementation((sql: string) => ({
      all: () => {
        if (sql.includes('FROM learning_session')) {
          return [
            { id: 's1', mode: 'drill', started_at: NOW },
            { id: 's2', mode: 'drill', started_at: NOW + 60000 },
            { id: 's3', mode: 'drill', started_at: NOW + 120000 },
          ];
        }
        return [];
      },
    }));
    const out = collectCalendarActivity('u1', NOW - 86400000, NOW + 86400000);
    const learning = out['2026-12-26']?.groups.find((g) => g.category === 'learning');
    expect(learning?.count).toBe(1);
    expect(learning?.items[0].title).toBe('单词练习 · 3 次');
  });
});
