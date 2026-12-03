import { beforeAll, afterAll, describe, expect, it, vi } from 'vitest';

vi.mock('../src/services/ollama-embed.js', () => ({
  embedText: vi.fn(async (text: string) => {
    if (String(text).includes('needle')) {
      const v = new Array(1536).fill(0);
      v[0] = 1;
      return v;
    }
    const v = new Array(1536).fill(0);
    v[1] = 1;
    return v;
  }),
}));

import { db, hasMemoryVec } from '../src/db.js';
import {
  bumpMemoryCache,
  normalizeMemoryVector,
  retrieveRelevantMemories,
} from '../src/services/memory-service.js';

const USER_ID = 'u_memory_vector_10k';
const AGENT_ID = 'a_memory_vector_10k';
const TOTAL = 10_050;

function vectorBytes(axis: 0 | 1): Buffer {
  const vec = new Array(1536).fill(0);
  vec[axis] = 1;
  return Buffer.from(new Float32Array(normalizeMemoryVector(vec)!).buffer);
}

function insertMemory(input: {
  id: string;
  type: 'agent' | 'profile' | 'session';
  agentId: string | null;
  content: string;
  axis: 0 | 1;
  status?: 'active' | 'superseded' | 'deleted';
  metadata?: Record<string, unknown>;
}): void {
  const now = Date.now();
  db.prepare(
    `INSERT INTO memory
     (id, user_id, agent_id, content, tags_json, embedding, metadata_json, created_at,
      last_used_at, type, kind, status, confidence, source_json)
     VALUES (?, ?, ?, ?, '[]', ?, ?, ?, ?, ?, 'fact', ?, 1, '{"sourceType":"manual"}')`,
  ).run(
    input.id,
    USER_ID,
    input.agentId,
    input.content,
    vectorBytes(input.axis),
    JSON.stringify(input.metadata || {}),
    now,
    now,
    input.type === 'profile' ? 'agent' : input.type,
    input.status || 'active',
  );
  const rowid = (db.prepare('SELECT rowid FROM memory WHERE id = ?').get(input.id) as { rowid: number }).rowid;
  db.prepare(
    `INSERT INTO memory_vec
     (memory_rowid, user_id, memory_type, agent_key, conversation_key, embedding)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(
    BigInt(rowid),
    USER_ID,
    input.type,
    input.agentId || '',
    String(input.metadata?.conversationId || ''),
    vectorBytes(input.axis),
  );
}

describe('memory_vec 万级召回', () => {
  beforeAll(() => {
    db.prepare('DELETE FROM memory_vec WHERE user_id = ?').run(USER_ID);
    db.prepare('DELETE FROM memory WHERE user_id = ?').run(USER_ID);
    db.prepare('DELETE FROM memory_recall_metric WHERE user_id = ?').run(USER_ID);
    bumpMemoryCache(USER_ID);

    const fill = db.prepare(
      `INSERT INTO memory
       (id, user_id, agent_id, content, tags_json, embedding, metadata_json, created_at,
        last_used_at, type, kind, status, confidence, source_json)
       VALUES (?, ?, NULL, ?, '[]', ?, '{}', ?, ?, 'agent', 'fact', 'active', 1, '{"sourceType":"manual"}')`,
    );
    const fillVec = db.prepare(
      `INSERT INTO memory_vec
       (memory_rowid, user_id, memory_type, agent_key, conversation_key, embedding)
       VALUES (?, ?, 'profile', '', '', ?)`,
    );
    const filler = vectorBytes(1);
    const now = Date.now();
    db.transaction(() => {
      for (let i = 0; i < TOTAL; i++) {
        const id = `mem_vec_fill_${i}`;
        fill.run(id, USER_ID, `普通记忆 ${i}`, filler, now - i, now - i);
        const rowid = (db.prepare('SELECT rowid FROM memory WHERE id = ?').get(id) as { rowid: number }).rowid;
        fillVec.run(BigInt(rowid), USER_ID, filler);
      }
    })();

    insertMemory({
      id: 'mem_vec_target',
      type: 'profile',
      agentId: null,
      content: 'needle 唯一命中的有效记忆',
      axis: 0,
    });
    insertMemory({
      id: 'mem_vec_superseded',
      type: 'profile',
      agentId: null,
      content: 'needle 已替代记忆不得召回',
      axis: 0,
      status: 'superseded',
    });
    insertMemory({
      id: 'mem_vec_deleted',
      type: 'profile',
      agentId: null,
      content: 'needle 已删除记忆不得召回',
      axis: 0,
      status: 'deleted',
    });
    insertMemory({
      id: 'mem_vec_other_agent',
      type: 'agent',
      agentId: 'a_other',
      content: 'needle 错误智能体作用域不得召回',
      axis: 0,
    });
    insertMemory({
      id: 'mem_vec_other_session',
      type: 'session',
      agentId: AGENT_ID,
      content: 'needle 其他会话不得召回',
      axis: 0,
      metadata: { conversationId: 'conv_other' },
    });
  });

  afterAll(() => {
    db.prepare('DELETE FROM memory_vec WHERE user_id = ?').run(USER_ID);
    db.prepare('DELETE FROM memory WHERE user_id = ?').run(USER_ID);
    db.prepare('DELETE FROM memory_recall_metric WHERE user_id = ?').run(USER_ID);
    bumpMemoryCache(USER_ID);
  });

  it('1 万条以上记忆仍通过 memory_vec 召回且硬过滤失效作用域', async () => {
    expect(hasMemoryVec).toBe(true);
    const started = Date.now();
    const items = await retrieveRelevantMemories(USER_ID, AGENT_ID, 'needle', {
      conversationId: 'conv_current',
      topK: 5,
    });
    const elapsed = Date.now() - started;

    expect(items.map((x) => x.id)).toContain('mem_vec_target');
    expect(items.map((x) => x.id)).not.toContain('mem_vec_superseded');
    expect(items.map((x) => x.id)).not.toContain('mem_vec_deleted');
    expect(items.map((x) => x.id)).not.toContain('mem_vec_other_agent');
    expect(items.map((x) => x.id)).not.toContain('mem_vec_other_session');
    expect(elapsed, '万级 memory_vec 召回不应退化为全量逐条余弦').toBeLessThan(8_000);
    const metric = db.prepare(
      'SELECT COUNT(*) AS c FROM memory_recall_metric WHERE user_id = ?',
    ).get(USER_ID) as { c: number };
    expect(metric.c).toBeGreaterThan(0);
  });
});
