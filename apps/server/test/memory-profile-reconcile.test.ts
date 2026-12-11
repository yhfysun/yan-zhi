import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { db } from '../src/db';
import {
  looksContradictory,
  reconcileProfileWithHandEdits,
} from '../src/services/memory-profile-reconcile';
import { userEntryLines, scheduleReadReconcile } from '../src/services/space-memory';
import { retrieveRelevantMemories } from '../src/services/memory-service';

// Octop 对照优化 ⑤：手写档案 ↔ 自动记忆异步对账。
//  - 只生成 supersede 候选送人审，绝不自动停用（旧记忆在人工确认前仍 active 且可召回）。
//  - 检测器偏保守：同主题 + 值型 token 互斥才算矛盾。

function uid(prefix = 'rc'): string { return `${prefix}_${randomUUID()}`; }

function seedMemory(userId: string, content: string): string {
  const id = `mem_${randomUUID()}`;
  const now = Date.now();
  db.prepare(
    `INSERT INTO memory (id, user_id, agent_id, content, created_at, last_used_at, type, status, confidence, kind, metadata_json, source_json)
     VALUES (?, ?, 'agent_x', ?, ?, ?, 'agent', 'active', 0.9, 'fact', '{}', ?)`,
  ).run(id, userId, content, now, now, JSON.stringify({ sourceType: 'assistant_inference' }));
  return id;
}

function pendingSupersede(userId: string): any[] {
  return db.prepare(
    `SELECT * FROM memory_candidate WHERE user_id = ? AND action = 'supersede' AND status = 'pending'`,
  ).all(userId) as any[];
}

function cleanup(userId: string): void {
  db.prepare('DELETE FROM memory_candidate WHERE user_id = ?').run(userId);
  db.prepare('DELETE FROM memory WHERE user_id = ?').run(userId);
  db.prepare('DELETE FROM memory_decision WHERE user_id = ?').run(userId);
  db.prepare('DELETE FROM memory_recall_metric WHERE user_id = ?').run(userId);
}

describe('手写档案对账 · 矛盾检测器 ⑤', () => {
  it('同主题不同值 → 判定矛盾', () => {
    expect(looksContradictory('日志保留期统一调整为 90 天', '日志保留期设为 30 天')).toBe(true);
    expect(looksContradictory('接口超时上限 5000ms', '接口超时上限 3000ms')).toBe(true);
  });
  it('相同/包含/无共享主题 → 不算矛盾', () => {
    expect(looksContradictory('日志保留期设为 30 天', '日志保留期设为 30 天')).toBe(false);
    expect(looksContradictory('日志保留期设为 30 天', '项目里日志保留期设为 30 天，按季度审计')).toBe(false);
    expect(looksContradictory('用户偏好深色主题', '数据库连接池上限 20')).toBe(false);
  });
});

describe('手写档案对账 · 候选生成（人审闸门）⑤', () => {
  it('手改矛盾值 → 生成 1 条 pending supersede，旧记忆仍 active 且可召回', async () => {
    const userId = uid('conflict');
    try {
      const memId = seedMemory(userId, '日志保留期设为 30 天');

      const created = await reconcileProfileWithHandEdits(userId, 'sp_1', [
        '日志保留期统一调整为 90 天',
      ]);
      expect(created, '★ 应生成 1 条对账候选').toBe(1);

      const cands = pendingSupersede(userId);
      expect(cands.length).toBe(1);
      expect(JSON.parse(cands[0].target_ids_json)).toContain(memId);

      // 安全底线：未经人工确认，旧记忆不得被停用/失效。
      const row = db.prepare('SELECT status FROM memory WHERE id = ?').get(memId) as any;
      expect(row.status, '★ 自动对账不得越权停用记忆').toBe('active');
      const mem = db.prepare('SELECT metadata_json FROM memory WHERE id = ?').get(memId) as any;
      expect(JSON.parse(mem.metadata_json).evidenceLost, '★ 对账不应把旧记忆标记失效').toBeFalsy();
    } finally { cleanup(userId); }
  });

  it('手改无矛盾内容 → 不产生候选', async () => {
    const userId = uid('clean');
    try {
      seedMemory(userId, '日志保留期设为 30 天');
      const created = await reconcileProfileWithHandEdits(userId, 'sp_1', ['用户喜欢用拼音输入法']);
      expect(created).toBe(0);
      expect(pendingSupersede(userId).length).toBe(0);
    } finally { cleanup(userId); }
  });

  it('同一条手改行匹配多个旧记忆 → 各生成独立候选（幂等键含目标 id，不互相覆盖）', async () => {
    const userId = uid('multi');
    try {
      seedMemory(userId, '缓存过期时间设为 300 秒');
      seedMemory(userId, '会话缓存过期时间默认 300 秒');
      const created = await reconcileProfileWithHandEdits(userId, 'sp_1', ['缓存过期时间调整为 600 秒'], { maxPerLine: 3 });
      expect(created, '★ 两个不同旧记忆应各自成候选').toBe(2);
    } finally { cleanup(userId); }
  });
});

describe('读时对账兜底 · 正文行提取 userEntryLines ⑤', () => {
  it('跳过头部/引用/自动进展行，剥掉 `- ` 与 `[日期]` 前缀，丢弃过短行', () => {
    const content = [
      '# 测试空间 · 空间记忆',
      '',
      '> 跨会话、所有智能体共享的长期记忆。每行一条，格式：- [日期] 内容',
      '- [2026-12-11] 日志保留期统一调整为 90 天',
      '- 2026-12-11 15:00 任务【已完成】小说改写第 1-3 章',
      '- ok',
      '普通自由文本一行（磁盘直改）',
    ].join('\n');
    const lines = userEntryLines(content);
    expect(lines).toContain('日志保留期统一调整为 90 天');
    expect(lines).toContain('普通自由文本一行（磁盘直改）');
    expect(lines.some((l) => l.startsWith('#') || l.startsWith('>'))).toBe(false);
    expect(lines.some((l) => l.includes('任务【'))).toBe(false);
    expect(lines.some((l) => l === 'ok')).toBe(false);
  });
});

describe('读时对账兜底 · scheduleReadReconcile（磁盘直改 MEMORY.md）⑤', () => {
  it('内容变化 → 触发对账生成 pending 候选；相同内容再读 → 水印跳过', async () => {
    const userId = uid('rd');
    const spaceId = uid('space');
    try {
      const memId = seedMemory(userId, '日志保留期设为 30 天');
      const content = [
        '# 空间记忆',
        '> 说明行，忽略',
        '- [2026-12-11] 日志保留期统一调整为 90 天',
        '- 2026-12-11 16:00 任务【进行中】无关流水',
      ].join('\n');

      const first = await scheduleReadReconcile(userId, spaceId, content);
      expect(first, '★ 读时对账应检出 1 条矛盾候选').toBe(1);

      const cands = pendingSupersede(userId);
      expect(cands.length).toBe(1);
      expect(JSON.parse(cands[0].target_ids_json)).toContain(memId);
      // 人工闸门：旧记忆未被停用
      expect((db.prepare('SELECT status FROM memory WHERE id = ?').get(memId) as any).status).toBe('active');

      // 相同内容再读 → 内容签名未变 → 跳过（0，不重复扫描/不叠加）
      const second = await scheduleReadReconcile(userId, spaceId, content);
      expect(second, '★ 相同内容应被水印跳过').toBe(0);
      expect(pendingSupersede(userId).length).toBe(1);
    } finally { cleanup(userId); }
  });

  it('档案里只有头部/进展行（无用户手记）→ 不对账', async () => {
    const userId = uid('rdnone');
    const spaceId = uid('space');
    try {
      seedMemory(userId, '日志保留期设为 30 天');
      const content = '# 空间记忆\n> 说明\n- 2026-12-11 16:00 任务【已完成】改写完成';
      const created = await scheduleReadReconcile(userId, spaceId, content);
      expect(created).toBe(0);
      expect(pendingSupersede(userId).length).toBe(0);
    } finally { cleanup(userId); }
  });
});
