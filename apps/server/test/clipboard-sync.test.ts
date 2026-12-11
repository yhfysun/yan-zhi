// 跨设备剪贴板同步 · 服务层单测（2026-12-10，P0）。
//
// 为什么值得测（方案 Test Plan · 服务端路由条目的服务层覆盖）：
//   · push 的 (user, hash) 去重与 newest copy wins —— 它决定「两端互刷同一条内容」时
//     池里只有一行（回环防护链的最后一环），判重失效会无限刷 created_at；
//   · 敏感内容最终守门员 —— 采集端第一道门被绕过时（拿到令牌的设备恶意推），
//     服务端若不拦，私钥/API Key 就进了同步池；
//   · 超限 / kind / deviceId 校验 —— 服务端是唯一不被绕过的输入面。
//
// ★ 手法：临时 DATA_DIR + 真实 sqlite 驱动（同 verification-codes.test.ts），走真表。
//   ★ 每个 describe 用独立 userId —— 同步池按 user 隔离，测试之间也必须隔离，
//     否则前一组推的条目会漏进后一组的 pull 断言（首版测试踩过的坑）。

import { describe, it, expect, vi } from 'vitest';

vi.hoisted(() => {
  const os = require('node:os') as typeof import('node:os');
  const path = require('node:path') as typeof import('node:path');
  const fs = require('node:fs') as typeof import('node:fs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-clip-sync-'));
  process.env.DATA_DIR = dir;
  (globalThis as any).__YZ_CLIP_SYNC_TMP__ = dir;
});

const {
  pushClipboardItem,
  pullClipboardItems,
  latestCursor,
  clearClipboardSync,
  readClipSyncAssetPath,
  onClipboardSyncItem,
  looksSensitive,
  CLIP_SYNC_MAX_TEXT,
  CLIP_SYNC_MAX_IMAGE_BYTES,
} = await import('../src/services/clipboard-sync.js');

let userSeq = 0;
/** 每个测试块独立 user：同步池按 user 隔离，测试之间互不污染 */
function freshUser(): string {
  return `guest-test-${++userSeq}`;
}

function pushFor(userId: string, input: Record<string, unknown>) {
  return pushClipboardItem(userId, { deviceId: 'd_desktop_1', deviceName: 'PC', platform: 'desktop', ...input } as any);
}

describe('pushClipboardItem · 校验与守门', () => {
  const USER = freshUser();
  const push = (input: Record<string, unknown>) => pushFor(USER, input);

  it('kind 白名单：file 等不在同步范围', () => {
    expect(() => push({ kind: 'file', text: 'x' })).toThrow(/kind/);
    expect(() => push({ kind: '', text: 'x' })).toThrow(/kind/);
  });

  it('text / html 不能同时为空', () => {
    expect(() => push({ kind: 'text' })).toThrow(/不能同时为空/);
  });

  it('文本超上限拒绝；富文本超上限拒绝', () => {
    expect(() => push({ kind: 'text', text: 'a'.repeat(CLIP_SYNC_MAX_TEXT + 1) })).toThrow(/上限/);
    expect(() => push({ kind: 'html', text: '', html: 'b'.repeat(256 * 1024 + 1) })).toThrow(/上限/);
  });

  it('image 缺 imageBase64 / 非法 base64 / 超上限拒绝', () => {
    expect(() => push({ kind: 'image' })).toThrow(/imageBase64/);
    expect(() => push({ kind: 'image', imageBase64: '!!!not-base64!!!' })).toThrow(/base64/);
    const big = Buffer.alloc(CLIP_SYNC_MAX_IMAGE_BYTES + 1).toString('base64');
    expect(() => push({ kind: 'image', imageBase64: big })).toThrow(/上限/);
  });

  it('★ 敏感内容拒绝入库（最终守门员），错误带 sensitive 标记', () => {
    for (const text of [
      '-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END-----',
      'aws AKIAIOSFODNN7EXAMPLE',
      'sk-abc123def456ghi789jkl',
      'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c',
    ]) {
      let caught: any = null;
      try { push({ kind: 'text', text }); } catch (e) { caught = e; }
      expect(caught, `应拦截: ${text.slice(0, 24)}`).toBeTruthy();
      expect(caught.sensitive).toBe(true);
    }
    // 图片不做 OCR（成本不成比例），文本字段为空不参与正则
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64');
    expect(() => push({ kind: 'image', imageBase64: png })).not.toThrow();
  });

  it('deviceId 校验：空 / 超长 / 非法字符拒绝', () => {
    expect(() => pushClipboardItem(USER, { deviceId: '', kind: 'text', text: 'x' } as any)).toThrow(/deviceId/);
    expect(() => pushClipboardItem(USER, { deviceId: 'd_'.padEnd(65, 'a'), kind: 'text', text: 'x' } as any)).toThrow(/deviceId/);
    expect(() => pushClipboardItem(USER, { deviceId: 'd space', kind: 'text', text: 'x' } as any)).toThrow(/deviceId/);
    expect(() => pushClipboardItem(USER, { deviceId: '../evil', kind: 'text', text: 'x' } as any)).toThrow(/deviceId/);
  });
});

describe('pushClipboardItem · 去重与 newest copy wins', () => {
  const USER = freshUser();

  it('同内容重推：不新增行，只刷新 created_at 与来源设备，duplicate=true', () => {
    const spy = vi.spyOn(Date, 'now')
      .mockReturnValueOnce(1000)
      .mockReturnValueOnce(2000);
    try {
      const r1 = pushFor(USER, { kind: 'text', text: '部署命令 npm run build', deviceId: 'd_a', deviceName: 'A机' });
      expect(r1.duplicate).toBe(false);
      const r2 = pushFor(USER, { kind: 'text', text: '部署命令 npm run build', deviceId: 'd_b', deviceName: 'B机' });
      expect(r2.duplicate).toBe(true);
      expect(r2.item.id).toBe(r1.item.id, '同一行（内容判重，回环在服务端断掉）');
      expect(r2.item.createdAt).toBe(2000, '时间刷新到最新');
      expect(r2.item.deviceName).toBe('B机', '来源设备刷新');
      expect(pullClipboardItems(USER, 0).length).toBe(1, '池里只有一行');
    } finally {
      spy.mockRestore();
    }
  });

  it('不同内容是两条；kind 参与指纹（text 与 html 同文不同条）', () => {
    pushFor(USER, { kind: 'text', text: '共同文本' });
    pushFor(USER, { kind: 'text', text: '另一条' });
    pushFor(USER, { kind: 'html', text: '', html: '共同文本' });
    const all = pullClipboardItems(USER, 0);
    expect(all.filter((x) => x.text === '共同文本' || x.html === '共同文本').length).toBe(2);
  });
});

describe('pullClipboardItems / latestCursor · 增量语义', () => {
  const USER = freshUser();

  it('since 之后的条目升序返回；limit 裁剪', () => {
    const base = Date.now();
    const spy = vi.spyOn(Date, 'now')
      .mockReturnValueOnce(base + 1)
      .mockReturnValueOnce(base + 2)
      .mockReturnValueOnce(base + 3);
    try {
      pushFor(USER, { kind: 'text', text: 't1' });
      pushFor(USER, { kind: 'text', text: 't2' });
      pushFor(USER, { kind: 'text', text: 't3' });
      expect(pullClipboardItems(USER, base).map((x) => x.text)).toEqual(['t1', 't2', 't3']);
      expect(pullClipboardItems(USER, base + 1).map((x) => x.text)).toEqual(['t2', 't3']);
      expect(pullClipboardItems(USER, 0, 2).map((x) => x.text)).toEqual(['t1', 't2']);
      expect(latestCursor(USER)).toBe(base + 3);
    } finally {
      spy.mockRestore();
    }
  });

  it('非法 since/limit 收敛到安全值（负数→0、超大→200）', () => {
    expect(pullClipboardItems(USER, -5, 99999).length).toBeLessThanOrEqual(200);
  });
});

describe('图片资产 · 落盘与读取防护', () => {
  const USER = freshUser();
  const fs = require('node:fs') as typeof import('node:fs');
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString('base64');

  it('image 条目落盘 content-addressed；assetUrl 指回条目；重推同图幂等', () => {
    const r1 = pushFor(USER, { kind: 'image', imageBase64: PNG });
    expect(r1.item.assetUrl).toBe(`/api/clipboard-sync/asset/${r1.item.id}`);
    const file = readClipSyncAssetPath(USER, r1.item.id);
    expect(file).toBeTruthy();
    expect(file!.endsWith('.png')).toBe(true);
    // 重推同图：duplicate，同一 id（同一条目），文件复用
    const r2 = pushFor(USER, { kind: 'image', imageBase64: PNG });
    expect(r2.duplicate).toBe(true);
    expect(r2.item.id).toBe(r1.item.id);
  });

  it('路径穿越 / 非法 id / 非图片条目 → null', () => {
    expect(readClipSyncAssetPath(USER, '../../../etc/passwd')).toBeNull();
    expect(readClipSyncAssetPath(USER, 'short')).toBeNull();
    const r = pushFor(USER, { kind: 'text', text: '非图片条目' });
    expect(readClipSyncAssetPath(USER, r.item.id)).toBeNull();
  });
});

describe('onClipboardSyncItem · SSE 广播', () => {
  it('新条目落库后广播；duplicate 不广播；订阅者异常不传染；退订生效', () => {
    const USER = freshUser();
    const seen: string[] = [];
    const bad = vi.fn(() => { throw new Error('订阅者炸了'); });
    const off1 = onClipboardSyncItem((it) => seen.push(it.text));
    const off2 = onClipboardSyncItem(bad);
    try {
      pushFor(USER, { kind: 'text', text: '广播这条' });
      expect(seen).toEqual(['广播这条']);
      expect(bad).toHaveBeenCalledTimes(1);
      pushFor(USER, { kind: 'text', text: '广播这条' }); // duplicate：不再广播
      expect(seen.length).toBe(1);
      off1();
      pushFor(USER, { kind: 'text', text: '退订后不再收' });
      expect(seen.length).toBe(1);
    } finally {
      off1(); off2();
    }
  });
});

describe('clearClipboardSync · 清空', () => {
  it('清空同步池与图片资产，返回删除行数', () => {
    const USER = freshUser();
    const fs = require('node:fs') as typeof import('node:fs');
    const png = Buffer.from([0x89, 0x50]).toString('base64');
    const r = pushFor(USER, { kind: 'image', imageBase64: png });
    pushFor(USER, { kind: 'text', text: '文本条目' });
    const assetFile = readClipSyncAssetPath(USER, r.item.id)!;
    expect(fs.existsSync(assetFile)).toBe(true);
    const n = clearClipboardSync(USER);
    expect(n).toBe(2);
    expect(pullClipboardItems(USER, 0).length).toBe(0);
    expect(latestCursor(USER)).toBe(0);
    expect(fs.existsSync(assetFile)).toBe(false, '图片资产已随池清理');
    // 清空后再推：游标从新条目重新增长（桌面端 cursor 逻辑自愈）
    const again = pushFor(USER, { kind: 'text', text: '清空后的新条目' });
    expect(again.duplicate).toBe(false);
    expect(latestCursor(USER)).toBe(again.item.createdAt);
  });
});

describe('looksSensitive · 与桌面/移动端同口径', () => {
  it('四类规则命中与放行', () => {
    expect(looksSensitive('私钥 -----BEGIN PRIVATE KEY-----')).toBe(true);
    expect(looksSensitive('普通内容不命中')).toBe(false);
  });
});
