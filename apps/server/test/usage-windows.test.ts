import { afterEach, describe, expect, it } from 'vitest';
import { db } from '../src/db.js';
import { getLocalUsageWindows } from '../src/services/usage-windows.js';

const userId = 'usage-window-test-user';
const ids: string[] = [];

function insertUsage(id: string, createdAt: number, input: number, cache: number, output: number, cost: number) {
  ids.push(id);
  db.prepare(
    `INSERT INTO usage_event (
       id, conversation_id, user_id, source, kind, input_tokens, cache_read_tokens,
       cache_write_tokens, output_tokens, cost_cny, estimated, created_at
     ) VALUES (?, 'c-test', ?, 'test', 'token', ?, ?, 0, ?, ?, 0, ?)`,
  ).run(id, userId, input, cache, output, cost, createdAt);
}

afterEach(() => {
  for (const id of ids.splice(0)) db.prepare('DELETE FROM usage_event WHERE id = ?').run(id);
});

describe('本机滚动用量窗口', () => {
  it('分别汇总近 5 小时与近 7 天，并排除窗口外记录', () => {
    const now = 1_800_000_000_000;
    insertUsage('u-5h', now - 60 * 60_000, 100, 20, 30, 0.12);
    insertUsage('u-2d', now - 2 * 86_400_000, 200, 10, 40, 0.34);
    insertUsage('u-8d', now - 8 * 86_400_000, 999, 0, 1, 9);

    const [fiveHours, sevenDays] = getLocalUsageWindows(userId, now);
    expect(fiveHours).toMatchObject({
      key: '5h', calls: 1, inputTokens: 100, cacheReadTokens: 20, outputTokens: 30,
      totalTokens: 150, costCny: 0.12,
    });
    expect(sevenDays).toMatchObject({ key: '7d', calls: 2, totalTokens: 400 });
    expect(sevenDays.costCny).toBeCloseTo(0.46, 4);
  });
});
