/**
 * §4.2 坑1 回归：图谱增量写入不得抹掉历史分片的实体↔切片关联。
 *
 * 旧实现每个 chunk 都 `DELETE kb_entity_chunk WHERE base_id`（整库）再只回填当前 chunk，
 * 且实体每次 INSERT OR REPLACE 用新 uuid → 早期 chunk 的 link 全部丢失。
 * 本测试直接驱动写入原语（绕开 LLM），复现两分片场景并断言修复。
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db.js';
import { applyFusedGraphToDb, reconcileEntityLinks } from '../src/services/kb.js';

const NS = `kbtest-${Date.now()}`;
const userId = `${NS}-u`;
const baseId = `${NS}-b`;
const doc1 = `${NS}-d1`;
const doc2 = `${NS}-d2`;
const chunk1 = `${NS}-c1`;
const chunk2 = `${NS}-c2`;

function insertRow(sql: string, ...args: unknown[]) {
  db.prepare(sql).run(...args);
}

beforeAll(() => {
  const ts = Date.now();
  insertRow('INSERT INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)', userId, `${NS}-user`, 'x', ts);
  insertRow('INSERT INTO knowledge_base (id, user_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)', baseId, userId, 'NS', ts, ts);
  for (const [id, docId, content] of [[doc1, doc1, '苹果 香蕉'], [doc2, doc2, '香蕉 樱桃']] as const) {
    insertRow('INSERT INTO knowledge_doc (id, base_id, user_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)', id, baseId, userId, id, ts, ts);
    insertRow('INSERT INTO knowledge_chunk (id, doc_id, base_id, user_id, chunk_index, content, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      id === doc1 ? chunk1 : chunk2, docId, baseId, userId, id === doc1 ? 0 : 1, content, ts);
  }
});

afterAll(() => {
  db.prepare('DELETE FROM kb_entity_chunk WHERE base_id = ?').run(baseId);
  db.prepare('DELETE FROM kb_relation WHERE base_id = ?').run(baseId);
  db.prepare('DELETE FROM kb_entity WHERE base_id = ?').run(baseId);
  db.prepare('DELETE FROM knowledge_chunk WHERE base_id = ?').run(baseId);
  db.prepare('DELETE FROM knowledge_doc WHERE base_id = ?').run(baseId);
  db.prepare('DELETE FROM knowledge_base WHERE id = ?').run(baseId);
  db.prepare('DELETE FROM user WHERE id = ?').run(userId);
});

describe('★ kb 图谱增量写入保留历史分片关联（§4.2 坑1）', () => {
  it('第二个分片处理后，第一个分片的实体关联仍在', () => {
    // chunk1：抽到 苹果 / 香蕉
    applyFusedGraphToDb(baseId,
      { entities: [{ name: '苹果', description: 'a' }, { name: '香蕉', description: 'b' }], relations: [{ source: '苹果', target: '香蕉', relation: '同类' }] },
      chunk1, ['苹果', '香蕉']);
    // chunk2：累积图谱 + 新实体 樱桃（fused 含历史，符合模型融合契约）
    const idBefore = (db.prepare('SELECT id FROM kb_entity WHERE base_id = ? AND name = ?').get(baseId, '苹果') as any).id;
    applyFusedGraphToDb(baseId,
      { entities: [{ name: '苹果', description: 'a' }, { name: '香蕉', description: 'b' }, { name: '樱桃', description: 'c' }], relations: [{ source: '苹果', target: '香蕉', relation: '同类' }, { source: '香蕉', target: '樱桃', relation: '相邻' }] },
      chunk2, ['樱桃']);

    const c1Links = (db.prepare('SELECT entity_id FROM kb_entity_chunk WHERE base_id = ? AND chunk_id = ?').all(baseId, chunk1) as any[]).length;
    const c2Links = (db.prepare('SELECT entity_id FROM kb_entity_chunk WHERE base_id = ? AND chunk_id = ?').all(baseId, chunk2) as any[]).length;
    expect(c1Links).toBe(2); // 苹果+香蕉 未被 chunk2 抹掉
    expect(c2Links).toBe(1); // 樱桃

    // 实体 id 稳定：处理 chunk2 后「苹果」仍是同一条记录
    const idAfter = (db.prepare('SELECT id FROM kb_entity WHERE base_id = ? AND name = ?').get(baseId, '苹果') as any).id;
    expect(idAfter).toBe(idBefore);

    // 关系累积存在且不重复
    const relCount = (db.prepare('SELECT COUNT(*) AS c FROM kb_relation WHERE base_id = ?').get(baseId) as any).c;
    expect(relCount).toBe(2);
  });

  it('reconcileEntityLinks 全量重建不报错且 link 数 > 0', () => {
    const res = reconcileEntityLinks(userId, baseId);
    expect(res.entities).toBe(3);
    expect(res.links).toBeGreaterThan(0);
  });
});
