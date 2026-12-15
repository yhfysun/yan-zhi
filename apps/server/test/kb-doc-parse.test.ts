/**
 * §4.2 坑2 回归：文档入库解析管道（文本 UTF-8 / 旧格式拒绝），不再 file.text() 读乱码。
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db.js';
import { addKnowledgeDoc } from '../src/services/kb.js';

const NS = `kbdoc-${Date.now()}`;
const userId = `${NS}-u`;
const baseId = `${NS}-b`;
const ts = () => Date.now();

beforeAll(() => {
  db.prepare('INSERT INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)').run(userId, `${NS}-user`, 'x', ts());
  db.prepare('INSERT INTO knowledge_base (id, user_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(baseId, userId, 'NS', ts(), ts());
});

afterAll(() => {
  db.prepare('DELETE FROM knowledge_chunk WHERE base_id = ?').run(baseId);
  db.prepare('DELETE FROM knowledge_doc WHERE base_id = ?').run(baseId);
  db.prepare('DELETE FROM knowledge_base WHERE id = ?').run(baseId);
  db.prepare('DELETE FROM user WHERE id = ?').run(userId);
});

function b64(s: string): string {
  return Buffer.from(s, 'utf8').toString('base64');
}

describe('★ addKnowledgeDoc 上传解析（§4.2 坑2）', () => {
  it('纯文本文件按 UTF-8 解码入库，metadata 记 parse_status=ok', async () => {
    const { doc, chunkCount } = await addKnowledgeDoc(userId, baseId, {
      name: '说明.txt',
      fileBase64: b64('知识库解析管道测试：中文内容不乱码。'),
      filename: '说明.txt',
      mime: 'text/plain',
    });
    expect(chunkCount).toBeGreaterThanOrEqual(1);
    const row = db.prepare('SELECT content, metadata_json FROM knowledge_doc WHERE id = ?').get(doc.id) as any;
    expect(row.content).toContain('中文内容不乱码');
    expect(JSON.parse(row.metadata_json).parse_status).toBe('ok');
    expect(JSON.parse(row.metadata_json).parser).toBe('utf8');
  });

  it('旧格式 .doc 抛出可读解析失败（不静默存乱码）', async () => {
    await expect(addKnowledgeDoc(userId, baseId, {
      name: 'legacy.doc',
      fileBase64: b64('whatever-bytes'),
      filename: 'legacy.doc',
      mime: 'application/msword',
    })).rejects.toThrow(/解析失败|旧格式/);
  });

  it('content 优先：显式内容不被上传字段覆盖', async () => {
    const { doc } = await addKnowledgeDoc(userId, baseId, {
      name: 'manual.md',
      content: '直接给定正文',
      fileBase64: b64('应被忽略'),
      filename: 'manual.md',
    });
    const row = db.prepare('SELECT content FROM knowledge_doc WHERE id = ?').get(doc.id) as any;
    expect(row.content).toBe('直接给定正文');
  });
});
