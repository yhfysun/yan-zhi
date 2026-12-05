/**
 * 收录服务 + 收件箱 + 去重版本链的守门测试（2026-12-05 · 三栏改造方案 §4.1 / 任务 2）
 *
 * ★ 三条命门（方案 §5.1 规则，破坏任何一条都是「知识库污染」级别故障）：
 *   ① 同库同内容哈希 ⇒ 关联不重建 —— 重复收录绝不产生第二条来源/版本；
 *   ② 同源内容变化 ⇒ 新版本追加，**旧版本 raw_content 原样保留**（覆盖 = 不可追溯）；
 *   ③ 收录落库即 is_readonly=1 —— 原文只读是默认值，不存在"忘记设置只读"的路径。
 *
 * ★ 测试种子坑（任务 1 实报）：服务端 knowledge_base/knowledge_doc 带 user_id NOT NULL，
 *   缺列的 INSERT OR IGNORE 会静默跳过 ⇒ 所有种子走服务函数或补全 FK 链。
 */

import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import { db } from '../src/db.js';
import {
  ensureKnowledgeWorkbenchSchema,
  captureSource,
  contentHashOf,
  listKnowledgeInbox,
  archiveInboxItem,
} from '../src/services/knowledge-workbench.js';

const USER = 'u_wb_cap';
const BASE = 'wb_cap_base';
const BASE2 = 'wb_cap_base2';

async function seed(): Promise<void> {
  db.prepare(
    'INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, 0)',
  ).run(USER, 'u_wb_cap', '!x');
  db.prepare(
    'INSERT OR IGNORE INTO knowledge_base (id, user_id, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(BASE, USER, '收录测试库', '', Date.now(), Date.now());
  db.prepare(
    'INSERT OR IGNORE INTO knowledge_base (id, user_id, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(BASE2, USER, '收录测试库二', '', Date.now(), Date.now());
}

beforeAll(async () => {
  ensureKnowledgeWorkbenchSchema();
  await seed();
});

afterEach(() => {
  db.prepare('DELETE FROM knowledge_inbox WHERE base_id IN (?, ?)').run(BASE, BASE2);
  db.prepare('DELETE FROM knowledge_source_version WHERE doc_id IN (SELECT id FROM knowledge_doc WHERE base_id IN (?, ?))').run(BASE, BASE2);
  db.prepare('DELETE FROM knowledge_doc WHERE base_id IN (?, ?)').run(BASE, BASE2);
});

const ARTICLE = 'agentscope 的快照机制：表格以 <csv>snapshot_id</csv> 占位符引用。'.repeat(3);

describe('★★ 收录：新来源落库三件套', () => {
  it('新收录 → doc（is_readonly=1）+ 版本 1 + 收件箱待整理', async () => {
    const r = await captureSource({
      baseId: BASE, userId: USER, sourceKind: 'browser_page',
      title: 'agentscope 快照机制', content: ARTICLE, url: 'https://mp.weixin.qq.com/s/abc',
    });
    expect(r.duplicate).toBe(false);
    expect(r.versioned).toBe(false);
    expect(r.version).toBe(1);

    const doc = db.prepare('SELECT * FROM knowledge_doc WHERE id = ?').get(r.docId) as any;
    expect(doc.is_readonly).toBe(1);
    expect(doc.source_kind).toBe('browser_page');
    expect(doc.content_hash).toBe(contentHashOf(ARTICLE));
    expect(doc.source_path).toBe('https://mp.weixin.qq.com/s/abc');

    const sv = db.prepare('SELECT * FROM knowledge_source_version WHERE doc_id = ?').all(r.docId);
    expect(sv.length).toBe(1);
    expect(sv[0].version).toBe(1);
    expect(sv[0].raw_content).toBe(ARTICLE);   // 版本链保存收录时的完整原文

    const inbox = listKnowledgeInbox(USER, BASE);
    expect(inbox.length).toBe(1);
    expect(inbox[0].status).toBe('pending');
    expect(inbox[0].doc_id).toBe(r.docId);
  });

  it('markdown 文件来源带 sourcePath；粘贴文本无来源标识', async () => {
    const r1 = await captureSource({
      baseId: BASE, userId: USER, sourceKind: 'markdown_file',
      title: '本地笔记', content: '# 笔记\n内容A', sourcePath: 'D:/notes/a.md',
    });
    expect(r1.version).toBe(1);
    const doc1 = db.prepare('SELECT source_path FROM knowledge_doc WHERE id = ?').get(r1.docId) as any;
    expect(doc1.source_path).toBe('D:/notes/a.md');

    const r2 = await captureSource({
      baseId: BASE, userId: USER, sourceKind: 'paste_text', title: '随手贴', content: '另一段独立文字',
    });
    expect(r2.duplicate).toBe(false);
    const doc2 = db.prepare('SELECT source_path FROM knowledge_doc WHERE id = ?').get(r2.docId) as any;
    expect(doc2.source_path).toBeNull();
  });
});

describe('★★★ 铁律①：同库同哈希 ⇒ 关联不重建', () => {
  it('重复收录同内容 ⇒ duplicate=true，不建新 doc/新版本，收件箱两条目指向同一 doc', async () => {
    const first = await captureSource({
      baseId: BASE, userId: USER, sourceKind: 'browser_page',
      title: '原文', content: ARTICLE, url: 'https://x.com/a',
    });
    const second = await captureSource({
      baseId: BASE, userId: USER, sourceKind: 'paste_text',
      title: '同一篇又贴了一次', content: ARTICLE,
    });
    expect(second.duplicate).toBe(true);
    expect(second.docId).toBe(first.docId);      // 关联到已有来源
    expect(second.version).toBe(first.version);  // 不产生新版本

    const docs = db.prepare('SELECT COUNT(*) c FROM knowledge_doc WHERE base_id = ?').get(BASE) as any;
    expect(docs.c).toBe(1);                       // ★ 不重复建来源
    const vers = db.prepare('SELECT COUNT(*) c FROM knowledge_source_version').get() as any;
    expect(vers.c).toBe(1);                       // ★ 不建重复版本
    expect(listKnowledgeInbox(USER, BASE).length).toBe(2);
  });

  it('★ 跨库同内容各自独立收录（不同库是独立空间，不跨库去重）', async () => {
    const a = await captureSource({ baseId: BASE, userId: USER, sourceKind: 'paste_text', title: '库一', content: ARTICLE });
    const b = await captureSource({ baseId: BASE2, userId: USER, sourceKind: 'paste_text', title: '库二', content: ARTICLE });
    expect(a.duplicate).toBe(false);
    expect(b.duplicate).toBe(false);
    expect(b.docId).not.toBe(a.docId);
  });
});

describe('★★★ 铁律②：同源内容变化 ⇒ 新版本，旧版本只追加不覆盖', () => {
  it('同 URL 内容变化 → version=2，旧版本 raw_content 原样保留，doc 是新投影', async () => {
    const v1 = '第一版内容：快照以占位符引用。';
    const v2 = '第二版内容：快照机制已更新为自动注册。';
    const url = 'https://x.com/doc';

    await captureSource({ baseId: BASE, userId: USER, sourceKind: 'browser_page', title: '官方文档', content: v1, url });
    const second = await captureSource({ baseId: BASE, userId: USER, sourceKind: 'browser_page', title: '官方文档', content: v2, url });

    expect(second.duplicate).toBe(false);
    expect(second.versioned).toBe(true);
    expect(second.version).toBe(2);

    const versions = db.prepare(
      'SELECT version, raw_content FROM knowledge_source_version WHERE doc_id = ? ORDER BY version',
    ).all(second.docId) as any[];
    expect(versions.length).toBe(2);
    expect(versions[0].version).toBe(1);
    expect(versions[0].raw_content).toBe(v1);     // ★ 旧版本原样保留
    expect(versions[1].raw_content).toBe(v2);

    const doc = db.prepare('SELECT content, content_hash FROM knowledge_doc WHERE id = ?').get(second.docId) as any;
    expect(doc.content).toBe(v2);                  // doc 行 = 当前投影
    expect(doc.content_hash).toBe(contentHashOf(v2));
  });

  it('同 URL 收录相同内容 ⇒ 走重复关联（不空转加版本）', async () => {
    const url = 'https://x.com/same';
    const first = await captureSource({ baseId: BASE, userId: USER, sourceKind: 'browser_page', title: 't', content: ARTICLE, url });
    const second = await captureSource({ baseId: BASE, userId: USER, sourceKind: 'browser_page', title: 't', content: ARTICLE, url });
    expect(second.duplicate).toBe(true);
    expect(second.version).toBe(1);
    const vers = db.prepare('SELECT COUNT(*) c FROM knowledge_source_version WHERE doc_id = ?').get(first.docId) as any;
    expect(vers.c).toBe(1);
  });
});

describe('收件箱流转', () => {
  it('状态过滤 + 归档', async () => {
    await captureSource({ baseId: BASE, userId: USER, sourceKind: 'chat_message', title: '聊天里的一条结论', content: '消息正文内容若干字。' });
    const inbox = listKnowledgeInbox(USER, BASE, 'pending');
    expect(inbox.length).toBe(1);
    archiveInboxItem(USER, inbox[0].id);
    expect(listKnowledgeInbox(USER, BASE, 'pending').length).toBe(0);
    expect(listKnowledgeInbox(USER, BASE).length).toBe(1);
    expect(listKnowledgeInbox(USER, BASE)[0].status).toBe('archived');
  });

  it('他人（非库主）不能读收件箱/归档', async () => {
    db.prepare(
      'INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, 0)',
    ).run('u_other_cap', 'other', '!x');
    await captureSource({ baseId: BASE, userId: USER, sourceKind: 'paste_text', title: 't', content: '内容内容内容。' });
    expect(() => listKnowledgeInbox('u_other_cap', BASE)).toThrow();
  });
});

describe('入参校验', () => {
  it('空内容 / 空标题 / 空库 id 都拒绝', async () => {
    await expect(captureSource({ baseId: BASE, userId: USER, sourceKind: 'paste_text', title: 't', content: '   ' })).rejects.toThrow(/内容为空/);
    await expect(captureSource({ baseId: BASE, userId: USER, sourceKind: 'paste_text', title: '  ', content: 'x' })).rejects.toThrow(/标题必填/);
    await expect(captureSource({ baseId: '', userId: USER, sourceKind: 'paste_text', title: 't', content: 'x' })).rejects.toThrow(/知识库必填/);
  });

  it('不存在的库拒绝', async () => {
    await expect(captureSource({ baseId: 'wb_not_exist', userId: USER, sourceKind: 'paste_text', title: 't', content: 'x' })).rejects.toThrow();
  });

  it('内容哈希是全文 sha256（不同内容必不同哈希）', () => {
    expect(contentHashOf('abc')).not.toBe(contentHashOf('abd'));
    expect(contentHashOf('abc')).toBe(contentHashOf('abc'));
    expect(contentHashOf('abc')).toMatch(/^sha256:[0-9a-f]{64}$/);
  });
});
