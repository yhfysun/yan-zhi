/**
 * clipboard-store 纯逻辑测试(2026-10-29)。
 * 重点覆盖会丢数据的那条:超期清理只能删非置顶、retention=0 不删任何东西。
 */
const { test, describe } = require('node:test');
const assert = require('node:assert');
const { normalizeGroupName, normalizeTags, pruneByAge } = require('../clipboard-store.cjs');

const DAY = 86400000;
const NOW = Date.UTC(2026, 9, 29, 12, 0, 0);

describe('pruneByAge', () => {
  test('retention 为 0 时不做任何清理(永久保留)', () => {
    const items = [{ id: 'a', createdAt: NOW - 999 * DAY }, { id: 'b', createdAt: NOW, pinned: true }];
    const { kept, removed } = pruneByAge(items, 0, NOW);
    assert.strictEqual(removed.length, 0);
    assert.strictEqual(kept.length, 2);
  });

  test('只清理超期的非置顶条目', () => {
    const items = [
      { id: 'old', createdAt: NOW - 40 * DAY },
      { id: 'oldPin', createdAt: NOW - 40 * DAY, pinned: true },
      { id: 'fresh', createdAt: NOW - 29 * DAY },
    ];
    const { kept, removed } = pruneByAge(items, 30, NOW);
    assert.deepStrictEqual(removed.map((i) => i.id), ['old']);
    assert.deepStrictEqual(kept.map((i) => i.id), ['oldPin', 'fresh']);
  });

  test('恰好落在截止时间上的条目保留(边界不误删)', () => {
    const items = [{ id: 'edge', createdAt: NOW - 30 * DAY }];
    const { removed } = pruneByAge(items, 30, NOW);
    assert.strictEqual(removed.length, 0);
  });

  test('非法入参不抛错', () => {
    assert.deepStrictEqual(pruneByAge(null, 7, NOW).kept, []);
    assert.strictEqual(pruneByAge([{ id: 'x', createdAt: 0 }], 'abc', NOW).removed.length, 0);
    // 脏条目(没有 createdAt)保持不动:时间未知时宁可留着,也不替用户删数据
    assert.strictEqual(pruneByAge([{ id: 'noTs' }], 1, NOW).removed.length, 0);
  });
});

describe('normalizeTags', () => {
  test('支持字符串分隔与数组两种入参,去 # 前缀', () => {
    assert.deepStrictEqual(normalizeTags('工作, #话术  、代码'), ['工作', '话术', '代码']);
    assert.deepStrictEqual(normalizeTags(['#工作', ' 话术 ']), ['工作', '话术']);
  });

  test('大小写不敏感去重且保留首个写法', () => {
    assert.deepStrictEqual(normalizeTags(['API', 'api', 'Api']), ['API']);
  });

  test('限制数量与单标签长度', () => {
    const many = Array.from({ length: 20 }, (_, i) => 't' + i);
    assert.strictEqual(normalizeTags(many).length, 8);
    const long = normalizeTags(['x'.repeat(50)]);
    assert.strictEqual(long[0].length, 20);
  });

  test('空值返回空数组', () => {
    assert.deepStrictEqual(normalizeTags(''), []);
    assert.deepStrictEqual(normalizeTags(null), []);
    assert.deepStrictEqual(normalizeTags(['  ', '#']), []);
  });
});

describe('normalizeGroupName', () => {
  test('折叠空白并截断超长名', () => {
    assert.strictEqual(normalizeGroupName('  工作   话术 '), '工作 话术');
    assert.strictEqual(normalizeGroupName('名'.repeat(40)).length, 24);
  });

  test('空名返回空串', () => {
    assert.strictEqual(normalizeGroupName('   '), '');
    assert.strictEqual(normalizeGroupName(null), '');
  });
});

/* ===== 跨设备同步纯逻辑(2026-12-10,P0) =====
 * 方案 Test Plan 对应:origin 归一化、远端不覆盖本地置顶、冲突取新、内容级判重。
 */
const {
  looksSensitiveText,
  shouldSyncItem,
  clipSyncBody,
  sameClipContent,
  normalizeSyncEntry,
  mergeRemoteItems,
  SYNC_MAX_TEXT,
  SYNC_MAX_IMAGE_BYTES,
} = require('../clipboard-store.cjs');

describe('looksSensitiveText', () => {
  test('私钥 / AWS AK / sk- key / JWT 命中', () => {
    assert.strictEqual(looksSensitiveText('-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----'), true);
    assert.strictEqual(looksSensitiveText('aws key AKIAIOSFODNN7EXAMPLE'), true);
    assert.strictEqual(looksSensitiveText('sk-abc123def456ghi789jkl'), true);
    assert.strictEqual(looksSensitiveText('eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c'), true);
  });

  test('普通文本不误伤', () => {
    assert.strictEqual(looksSensitiveText('明天下午三点开会,记得带笔记本'), false);
    assert.strictEqual(looksSensitiveText('sk 前缀但不足长度 sk-abc'), false);
  });
});

describe('shouldSyncItem', () => {
  test('file 类型不同步(文件互传是后续独立能力)', () => {
    assert.strictEqual(shouldSyncItem({ kind: 'file', text: 'x' }).ok, false);
  });

  test('空条目 / 空文本拒绝', () => {
    assert.strictEqual(shouldSyncItem(null).ok, false);
    assert.strictEqual(shouldSyncItem({ kind: 'text', text: '', html: '' }).ok, false);
  });

  test('文本超上限拒绝;图片缺体积 / 超上限拒绝', () => {
    assert.strictEqual(shouldSyncItem({ kind: 'text', text: 'a'.repeat(SYNC_MAX_TEXT + 1) }).ok, false);
    assert.strictEqual(shouldSyncItem({ kind: 'image', size: 0 }).ok, false);
    assert.strictEqual(shouldSyncItem({ kind: 'image', size: SYNC_MAX_IMAGE_BYTES + 1 }).ok, false);
    assert.strictEqual(shouldSyncItem({ kind: 'image', size: 1024 }).ok, true);
  });

  test('敏感内容默认跳过;显式关闭后放行', () => {
    const item = { kind: 'text', text: 'token sk-abc123def456ghi789jkl' };
    assert.strictEqual(shouldSyncItem(item).ok, false);
    assert.strictEqual(shouldSyncItem(item, { skipSensitive: false }).ok, true);
  });
});

describe('clipSyncBody', () => {
  test('文本条目:identity 透传,kind=text', () => {
    const body = clipSyncBody({ kind: 'text', text: 'hello', html: '', sourceApp: 'vscode' }, { deviceId: 'd_a', deviceName: 'PC', platform: 'desktop' });
    assert.strictEqual(body.kind, 'text');
    assert.strictEqual(body.deviceId, 'd_a');
    assert.strictEqual(body.deviceName, 'PC');
    assert.strictEqual(body.platform, 'desktop');
    assert.strictEqual(body.sourceApp, 'vscode');
  });

  test('富文本 → kind=html;图片 → kind=image + imageBase64 由调用方填', () => {
    assert.strictEqual(clipSyncBody({ kind: 'text', text: '', html: '<b>x</b>' }, {}).kind, 'html');
    const img = clipSyncBody({ kind: 'image', text: '', html: '', _imageBase64: 'QUJD' }, {});
    assert.strictEqual(img.kind, 'image');
    assert.strictEqual(img.imageBase64, 'QUJD');
  });
});

describe('sameClipContent', () => {
  test('syncHash 优先(服务端口径一致即同一条)', () => {
    assert.strictEqual(sameClipContent({ syncHash: 'h1' }, { syncHash: 'h1' }), true);
    assert.strictEqual(sameClipContent({ syncHash: 'h1' }, { syncHash: 'h2', text: '同文' }), false);
  });

  test('本地 hash 与服务端 hash 口径不同但文本相同 → 同一条(判重兜底的关键路径)', () => {
    const local = { hash: 'local-sha', kind: 'text', text: '部署命令 npm run build' };
    const remote = { hash: 'server-sha', kind: 'text', text: '部署命令 npm run build' };
    assert.strictEqual(sameClipContent(local, remote), true);
  });

  test('图片按 imageSha1(原始字节指纹)判重', () => {
    assert.strictEqual(sameClipContent({ kind: 'image', imageSha1: 'aa' }, { kind: 'image', imageSha1: 'aa' }), true);
    assert.strictEqual(sameClipContent({ kind: 'image', imageSha1: 'aa' }, { kind: 'image', imageSha1: 'bb' }), false);
  });

  test('不同文本 / 空文本不是同一条', () => {
    assert.strictEqual(sameClipContent({ text: 'a' }, { text: 'b' }), false);
    assert.strictEqual(sameClipContent({ text: '' }, { text: 'b' }), false);
    assert.strictEqual(sameClipContent(null, { text: 'b' }), false);
  });
});

describe('normalizeSyncEntry', () => {
  const NOW = Date.UTC(2026, 11, 10, 8, 0, 0);

  test('text 条目归一化:origin=remote、id r_ 前缀、pinned 恒 false', () => {
    const e = normalizeSyncEntry({ id: 'srv1', kind: 'text', text: 'hi', hash: 'srv-sha', deviceId: 'd_m', deviceName: '手机', createdAt: NOW }, { now: NOW });
    assert.strictEqual(e.origin, 'remote');
    assert.strictEqual(e.id.startsWith('r_'), true);
    assert.strictEqual(e.syncHash, 'srv-sha');
    assert.strictEqual(e.pinned, false);
    assert.strictEqual(e.deviceName, '手机');
    assert.strictEqual(e.createdAt, NOW);
  });

  test('image 条目:imageSha1 + assetUrl 透传', () => {
    const e = normalizeSyncEntry({ kind: 'image', text: '', imageSha1: 'img-sha', assetUrl: '/api/clipboard-sync/asset/x', bytes: 123, createdAt: NOW }, { now: NOW });
    assert.strictEqual(e.kind, 'image');
    assert.strictEqual(e.imageSha1, 'img-sha');
    assert.strictEqual(e.assetUrl, '/api/clipboard-sync/asset/x');
    assert.strictEqual(e.size, 123);
  });

  test('非法条目判废:未知类型 / 空文本', () => {
    assert.strictEqual(normalizeSyncEntry({ kind: 'file', text: 'x' }, { now: NOW }), null);
    assert.strictEqual(normalizeSyncEntry({ kind: 'text', text: '' }, { now: NOW }), null);
    assert.strictEqual(normalizeSyncEntry(null, { now: NOW }), null);
  });

  test('createdAt 非法时用 now 兜底', () => {
    const e = normalizeSyncEntry({ kind: 'text', text: 'hi', createdAt: 'bad' }, { now: NOW });
    assert.strictEqual(e.createdAt, NOW);
  });
});

describe('mergeRemoteItems', () => {
  const NOW = Date.UTC(2026, 11, 10, 8, 0, 0);
  const remote = (text, createdAt, extra) => ({ kind: 'text', text, createdAt, ...extra });

  test('远端新条目加入;本地已有同内容(含置顶)→ 跳过且不覆盖本地 pinned/tags', () => {
    const local = [
      { id: 'l1', kind: 'text', text: '共同内容', pinned: true, tags: ['工作'], createdAt: NOW - 1000, hash: 'local-hash' },
      { id: 'l2', kind: 'text', text: '仅本地', createdAt: NOW - 2000 },
    ];
    const r = mergeRemoteItems(local, [remote('共同内容', NOW), remote('远端新内容', NOW - 500)], { maxItems: 500, now: NOW });
    assert.strictEqual(r.added.length, 1);
    assert.strictEqual(r.added[0].text, '远端新内容');
    const kept = r.items.find((x) => x.text === '共同内容');
    assert.strictEqual(kept.pinned, true, '远端不得覆盖本地置顶');
    assert.deepStrictEqual(kept.tags, ['工作'], '远端不得覆盖本地标签');
  });

  test('批量到达保持时间序(新的在前)', () => {
    const r = mergeRemoteItems([], [remote('older', NOW - 100), remote('newer', NOW)], { maxItems: 10, now: NOW });
    assert.strictEqual(r.items[0].text, 'newer');
    assert.strictEqual(r.items[1].text, 'older');
  });

  test('超出 maxItems 裁掉最旧的非置顶;置顶受保护', () => {
    // 本地列表真实布局是「新的在前」,裁剪从尾部(最旧)开始;置顶条目跳过
    const local = [
      { id: 'o2', kind: 'text', text: '旧2', createdAt: NOW - 4000 },
      { id: 'o1', kind: 'text', text: '旧1', createdAt: NOW - 5000 },
      { id: 'p', kind: 'text', text: '置顶旧条目', pinned: true, createdAt: NOW - 9000 },
    ];
    const r = mergeRemoteItems(local, [remote('远端新', NOW)], { maxItems: 3, now: NOW });
    assert.strictEqual(r.items.length, 3);
    assert.strictEqual(r.overflow, 1);
    assert.strictEqual(r.items.some((x) => x.text === '旧1'), false, '最旧非置顶被裁');
    assert.strictEqual(r.items.some((x) => x.text === '置顶旧条目'), true, '置顶不裁');
  });

  test('已是 remote 结构的条目直接使用(不重复归一化)', () => {
    const e = normalizeSyncEntry(remote('已归一化', NOW), { now: NOW });
    const r = mergeRemoteItems([], [e], { maxItems: 10, now: NOW });
    assert.strictEqual(r.items[0].id, e.id);
  });
});
