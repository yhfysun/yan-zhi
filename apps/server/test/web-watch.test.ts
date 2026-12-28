import { describe, expect, it } from 'vitest';
import { db } from '../src/db.js';
import {
  extractReadableText, hashContent, createWebWatch, listWebWatches,
  deleteWebWatch, setWebWatchEnabled, checkWebWatch, tickWebWatches,
} from '../src/services/web-watch.js';
import { listAuditTimeline } from '../src/services/audit-timeline.js';

const U = 'u_web_watch_test';

function fakeFetch(html: string) {
  return (async () => new Response(html, { status: 200, headers: { 'content-type': 'text/html' } })) as any;
}

describe('web-watch（目标网页变化监控）', () => {
  it('抽取正文并去掉脚本/样式/标签', () => {
    const text = extractReadableText('<html><head><style>.a{}</style><script>alert(1)</script></head><body><h1>标题</h1><p>正文 &amp; 内容</p></body></html>');
    expect(text).toBe('标题 正文 & 内容');
    expect(hashContent(text)).toBe(hashContent('标题 正文 & 内容'));
    expect(hashContent(text)).not.toBe(hashContent('标题 正文 & 内容2'));
  });

  it('创建/列出/启停/删除', () => {
    const w = createWebWatch(U, { name: '价格页', url: 'https://example.com/price', intervalMinutes: 30 });
    expect(w.id).toMatch(/^ww_/);
    expect(w.intervalMinutes).toBe(30);
    expect(listWebWatches(U).some((x) => x.id === w.id)).toBe(true);
    expect(setWebWatchEnabled(U, w.id, false)?.enabled).toBe(false);
    expect(deleteWebWatch(U, w.id)).toBe(true);
    expect(listWebWatches(U).some((x) => x.id === w.id)).toBe(false);
  });

  it('非法 URL 被拒绝', () => {
    expect(() => createWebWatch(U, { url: 'not-a-url' })).toThrow(/URL/);
    expect(() => createWebWatch(U, { url: 'ftp://example.com' })).toThrow(/http\/https/);
  });

  it('首次抓取只记录基线；内容变化后标记 changed 并写审计', async () => {
    const w = createWebWatch(U, { name: '监控页', url: 'https://example.com/watch' });
    const first = await checkWebWatch(w, { fetchImpl: fakeFetch('<p>版本 1</p>') });
    expect(first).toMatchObject({ ok: true, changed: false, firstRun: true });

    const fresh = listWebWatches(U).find((x) => x.id === w.id)!;
    const same = await checkWebWatch(fresh, { fetchImpl: fakeFetch('<p>版本 1</p>') });
    expect(same).toMatchObject({ ok: true, changed: false, firstRun: false });

    const again = listWebWatches(U).find((x) => x.id === w.id)!;
    const changed = await checkWebWatch(again, { fetchImpl: fakeFetch('<p>版本 2</p>') });
    expect(changed).toMatchObject({ ok: true, changed: true, firstRun: false });

    const updated = listWebWatches(U).find((x) => x.id === w.id)!;
    expect(updated.lastChangedAt).toBeTruthy();
    expect(listAuditTimeline(U, { category: 'goal' }).some((e) => e.action === 'web_watch.changed')).toBe(true);
    deleteWebWatch(U, w.id);
  });

  it('抓取失败记录 last_error 与审计', async () => {
    const w = createWebWatch(U, { name: '失败页', url: 'https://example.com/fail' });
    const failing = (async () => { throw new Error('connect ECONNREFUSED'); }) as any;
    const r = await checkWebWatch(w, { fetchImpl: failing });
    expect(r.ok).toBe(false);
    expect(r.error).toContain('ECONNREFUSED');
    const updated = listWebWatches(U).find((x) => x.id === w.id)!;
    expect(updated.lastError).toContain('ECONNREFUSED');
    expect(listAuditTimeline(U, { category: 'goal' }).some((e) => e.action === 'web_watch.error')).toBe(true);
    deleteWebWatch(U, w.id);
  });

  it('tickWebWatches 只检查到期项', async () => {
    const w = createWebWatch(U, { name: '到期页', url: 'https://example.com/due', intervalMinutes: 10 });
    let calls = 0;
    const countingFetch = (async () => { calls += 1; return new Response('<p>ok</p>', { status: 200 }); }) as any;
    await tickWebWatches(Date.now(), { fetchImpl: countingFetch, limit: 10 });
    expect(calls).toBeGreaterThanOrEqual(1);
    const after = listWebWatches(U).find((x) => x.id === w.id)!;
    expect(after.lastCheckedAt).toBeTruthy();
    // 刚检查过且未到期 → 不再检查
    const beforeCalls = calls;
    db.prepare('UPDATE web_watch SET last_checked_at = ? WHERE id = ?').run(Date.now(), w.id);
    await tickWebWatches(Date.now(), { fetchImpl: countingFetch, limit: 10 });
    expect(calls).toBe(beforeCalls);
    deleteWebWatch(U, w.id);
  });
});
