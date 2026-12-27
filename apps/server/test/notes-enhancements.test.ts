// 笔记增强回归（2026-12-27）：私密笔记/应用锁、扫描 OCR 入笔记、导出 Markdown/PDF/长图。
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import { db } from '../src/db';

const ocrMock = vi.hoisted(() => vi.fn(async () => ({
  text: '扫描出来的第一行\n第二行内容',
  provider: 'rapidocr' as const,
  confidence: 98.5,
})));
vi.mock('../src/services/ocr', () => ({ runOcr: ocrMock }));

import {
  createNote, listNotes, getNote, getNoteForView, hasNoteLockPassword, setNoteLockPassword,
  verifyNoteLockPassword, setNoteLocked, unlockNote, clearNoteLockPassword, updateNote,
} from '../src/notes/service';
import { exportNote, noteToMarkdown, noteToHtml } from '../src/notes/export';
import notesRoutes from '../src/routes/notes';

const uid = `note-enhance-${Date.now()}`;

describe('私密笔记 / 应用锁', () => {
  it('本地口令加盐哈希；设置/校验/清除', () => {
    expect(hasNoteLockPassword(uid)).toBe(false);
    expect(() => setNoteLockPassword(uid, '12')).toThrow(/至少 4 位/);
    setNoteLockPassword(uid, 'open-sesame');
    expect(hasNoteLockPassword(uid)).toBe(true);
    expect(verifyNoteLockPassword(uid, 'open-sesame')).toBe(true);
    expect(verifyNoteLockPassword(uid, 'wrong')).toBe(false);
    // 口令哈希不落明文
    const row = db.prepare('SELECT password_hash, salt FROM note_lock WHERE user_id = ?').get(uid) as { password_hash: string; salt: string };
    expect(row.password_hash).not.toContain('open-sesame');
    expect(row.salt.length).toBeGreaterThanOrEqual(16);
  });

  it('私密笔记：列表/详情隐藏正文，正确口令解锁后才返回内容', () => {
    const n = createNote(uid, { title: '私密日记', content: '只给自己看的秘密内容' });
    const locked = setNoteLocked(uid, n.id, true);
    expect(locked.locked).toBe(true);

    const listed = listNotes(uid, { q: '私密日记' }).find((x) => x.id === n.id)!;
    expect(listed.locked).toBe(true);
    expect(listed.content).toBe('');
    const view = getNoteForView(uid, n.id)!;
    expect(view.content).toBe('');
    // 内部 getNote 仍保留完整内容（供领域投影等内部链路）
    expect(getNote(uid, n.id)!.content).toContain('秘密内容');

    expect(() => unlockNote(uid, n.id, 'bad')).toThrow(/口令不正确/);
    const unlocked = unlockNote(uid, n.id, 'open-sesame');
    expect(unlocked.content).toContain('秘密内容');

    // 取消私密后列表恢复正文
    setNoteLocked(uid, n.id, false);
    expect(listNotes(uid, { q: '私密日记' }).find((x) => x.id === n.id)!.content).toContain('秘密内容');
  });

  it('未设置口令时拒绝把笔记设为私密', () => {
    const other = `note-enhance-other-${Date.now()}`;
    const n = createNote(other, { title: '没口令' });
    expect(() => setNoteLocked(other, n.id, true)).toThrow(/应用锁口令/);
  });

  it('清除口令会同时解除全部私密标记', () => {
    const n = createNote(uid, { title: '清除口令样本', content: 'secret' });
    setNoteLocked(uid, n.id, true);
    clearNoteLockPassword(uid, 'open-sesame');
    expect(hasNoteLockPassword(uid)).toBe(false);
    expect(getNote(uid, n.id)!.locked).toBe(false);
    expect(getNote(uid, n.id)!.content).toBe('secret');
  });
});

describe('笔记导出', () => {
  it('Markdown 导出包含标题/正文/字段；HTML 可直接打印', async () => {
    const n = createNote(uid, { title: '导出样本', content: '# 小标题\n正文一段', categoryName: '导出类' });
    updateNote(uid, n.id, { data: { note: '值' } });
    const fresh = getNote(uid, n.id)!;
    const md = noteToMarkdown(fresh);
    expect(md).toContain('# 导出样本');
    expect(md).toContain('小标题');
    expect(md).toContain('分类：导出类');
    const html = noteToHtml(fresh);
    expect(html).toContain('<!doctype html>');
    expect(html).toContain('正文一段');
    expect(html).toContain('@media print');

    const result = await exportNote(fresh, 'md');
    expect(result.format).toBe('md');
    expect(result.filename).toBe('导出样本.md');
    expect(result.mime).toContain('text/markdown');
    expect(result.content).toContain('# 导出样本');
  });

  it('PDF / 长图导出：有二进制或回退可打印 HTML，均可用', async () => {
    const n = createNote(uid, { title: '长图样本', content: '长图内容' });
    for (const format of ['pdf', 'longimage'] as const) {
      const result = await exportNote(n, format);
      expect(['application/pdf', 'image/png', 'text/html; charset=utf-8']).toContain(result.mime);
      expect(result.base64 || result.content).toBeTruthy();
      if (result.fallback) expect(result.content).toContain('@media print');
    }
  });
});

describe('扫描/照片入笔记（路由，复用 OCR 栈）', () => {
  let server: Server;
  let baseUrl = '';
  beforeAll(async () => {
    db.prepare('INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)')
      .run('guest', 'guest', '!test-no-login', 0);
    const app = express();
    app.use(express.json({ limit: '16mb' }));
    app.use('/api/notes', notesRoutes);
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        const port = typeof addr === 'object' && addr ? addr.port : 0;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });
  afterAll(async () => {
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('上传图片 → OCR 文本 + 原图附件 + 自动创建笔记', async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
    const res = await fetch(`${baseUrl}/api/notes/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'scan-test.png', base64: png.toString('base64'), create: true, title: '扫描标题' }),
    });
    expect(res.status).toBe(200);
    const body = await res.json() as any;
    expect(ocrMock).toHaveBeenCalled();
    expect(body.data.text).toContain('扫描出来的第一行');
    expect(body.data.url).toContain('/api/generated/images/');
    expect(body.data.note.title).toBe('扫描标题');
    expect(body.data.note.content).toContain('扫描出来的第一行');
    expect(body.data.note.content).toContain(body.data.url);
    expect(body.data.note.source).toBe('scan');
  });

  it('导出路由：私密笔记未解锁拒绝导出；普通笔记可导出 md', async () => {
    const lockUid = 'guest';
    setNoteLockPassword(lockUid, 'guest-lock-pass');
    const secret = createNote(lockUid, { title: '路由私密导出', content: 'secret-body' });
    setNoteLocked(lockUid, secret.id, true);
    const denied = await fetch(`${baseUrl}/api/notes/notes/${secret.id}/export?format=md`);
    expect(denied.status).toBe(403);

    const open = createNote(lockUid, { title: '路由普通导出', content: 'open-body' });
    const ok = await fetch(`${baseUrl}/api/notes/notes/${open.id}/export?format=md`);
    expect(ok.status).toBe(200);
    const body = await ok.json() as any;
    expect(body.data.format).toBe('md');
    expect(body.data.content).toContain('open-body');

    // 列表里私密笔记正文被隐藏；解锁接口返回正文
    const listed = await (await fetch(`${baseUrl}/api/notes/notes?q=${encodeURIComponent('路由私密导出')}`)).json() as any;
    expect(listed.data.find((n: any) => n.id === secret.id).content).toBe('');
    const unlocked = await (await fetch(`${baseUrl}/api/notes/notes/${secret.id}/unlock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'guest-lock-pass' }),
    })).json() as any;
    expect(unlocked.data.content).toBe('secret-body');
  });
});
