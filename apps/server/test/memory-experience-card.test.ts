import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { db } from '../src/db';
import {
  buildExperienceCard, captureMemoryExperience, experienceNodePath,
  formatExperienceCard, parseExperienceCard,
} from '../src/services/memory-experience';

function uid(prefix = 'exp'): string {
  return `${prefix}_${randomUUID()}`;
}

function cleanup(userId: string): void {
  db.prepare('DELETE FROM memory_candidate WHERE user_id = ?').run(userId);
  db.prepare('DELETE FROM memory_node WHERE user_id = ?').run(userId);
  db.prepare('DELETE FROM user WHERE id = ?').run(userId);
}

const GOOD = '场景：修复登录接口 500\n问题：token 过期后未刷新\n做法：先清 localStorage 再重取 token\n结果：接口恢复 200';

describe('记忆经验卡', () => {
  it('四段解析与格式化', () => {
    const card = parseExperienceCard(GOOD);
    expect(card?.scene).toBe('修复登录接口 500');
    expect(card?.approach).toContain('localStorage');
    expect(formatExperienceCard(card!)).toBe(GOOD);
    expect(parseExperienceCard('场景：只有场景')).toBeNull();
    expect(parseExperienceCard('')).toBeNull();
  });

  it('节点路径按空间与任务类型分层，非法字符退化', () => {
    expect(experienceNodePath('space_1', 'dev')).toBe('/experience/space_1/dev');
    expect(experienceNodePath(null, null)).toBe('/experience/personal/general');
    expect(experienceNodePath('bad path!', '中文')).toBe('/experience/bad-path/general');
  });

  it('buildExperienceCard 用注入 call 生成，坏输出与模型失败返回 null', async () => {
    const input = {
      userId: uid('build'), conversationId: 'conv_1', summary: '做了登录修复', outcome: 'completed' as const,
    };
    const ok = await buildExperienceCard(input, async () => GOOD);
    expect(ok?.result).toBe('接口恢复 200');
    expect(await buildExperienceCard(input, async () => '瞎写')).toBeNull();
    expect(await buildExperienceCard(input, async () => { throw new Error('down'); })).toBeNull();
    expect(await buildExperienceCard({ ...input, summary: '' }, async () => GOOD)).toBeNull();
  });

  it('captureMemoryExperience 幂等：同 conv + taskType + outcome 只落一条候选', async () => {
    const userId = uid('cap');
    try {
      db.prepare('INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)')
        .run(userId, userId, '!test-no-login', 0);
      const base = {
        userId, conversationId: 'conv_exp_1', summary: '完成了支付回调修复',
        outcome: 'completed' as const, taskType: 'dev', spaceId: 'space_1',
      };
      const first = await captureMemoryExperience(base, async () => GOOD);
      const second = await captureMemoryExperience(base, async () => GOOD);
      const rows = db.prepare(
        "SELECT id, content, source_json FROM memory_candidate WHERE user_id = ? AND kind = 'experience'",
      ).all(userId) as any[];
      expect(rows.length).toBe(1);
      expect(first.created + second.created).toBeGreaterThanOrEqual(0);
      expect(rows[0].content).toContain('场景：');
      const source = JSON.parse(rows[0].source_json);
      expect(source.nodePath).toBe('/experience/space_1/dev');
      expect(db.prepare('SELECT id FROM memory_node WHERE user_id = ? AND path = ?').get(userId, '/experience/space_1/dev')).toBeTruthy();
    } finally { cleanup(userId); }
  });

  it('模型失败时不落候选且不抛', async () => {
    const userId = uid('fail');
    try {
      const result = await captureMemoryExperience({
        userId, conversationId: 'conv_fail', summary: '有结论', outcome: 'max_steps',
      }, async () => { throw new Error('model down'); });
      expect(result).toEqual({ created: 0, pending: 0 });
      expect(db.prepare('SELECT COUNT(*) AS n FROM memory_candidate WHERE user_id = ?').get(userId)).toMatchObject({ n: 0 });
    } finally { cleanup(userId); }
  });
});
