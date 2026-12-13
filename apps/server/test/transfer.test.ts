// 跨设备文件互传 · 服务层单测（2026-12-11，P1）。
//
// 为什么值得测：
//   · 分片大小 / 序号 / 末片约束 —— 错一条就是静默损坏的文件；
//   · 流式哈希校验 —— accept 时 hash 与声明不符必须 verified=false（接收端据此重传）；
//   · 临时文件名由服务端生成 —— 发送端带路径的文件名不能影响落盘位置（fx2 硬化项）；
//   · 2GB 上限与 sha1 格式校验 —— 服务端是唯一不被绕过的输入面。
//
// 手法：临时 DATA_DIR + 真实 sqlite（同 clipboard-sync.test.ts）；每个 describe 独立 userId。

import { describe, it, expect, vi } from 'vitest';

vi.hoisted(() => {
  const os = require('node:os') as typeof import('node:os');
  const path = require('node:path') as typeof import('node:path');
  const fs = require('node:fs') as typeof import('node:fs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-transfer-'));
  process.env.DATA_DIR = dir;
});

const {
  createOffer,
  writeChunk,
  readChunk,
  acceptTransfer,
  cancelTransfer,
  listTransfers,
  TRANSFER_CHUNK_SIZE,
  TRANSFER_MAX_SIZE,
} = await import('../src/services/transfer.js');
const { createHash } = await import('node:crypto');

let seq = 0;
function freshUser(): string {
  return `guest-transfer-${++seq}`;
}

function sha1(buf: Buffer): string {
  return createHash('sha1').update(buf).digest('hex');
}

describe('createOffer · 校验与硬化', () => {
  it('size / hash / fileName / deviceId 校验', () => {
    const USER = freshUser();
    expect(() => createOffer(USER, { deviceId: 'd1', fileName: 'a.txt', size: 0, hash: sha1(Buffer.from('x')) })).toThrow(/size/);
    expect(() => createOffer(USER, { deviceId: 'd1', fileName: 'a.txt', size: TRANSFER_MAX_SIZE + 1, hash: sha1(Buffer.from('x')) })).toThrow(/上限/);
    expect(() => createOffer(USER, { deviceId: 'd1', fileName: 'a.txt', size: 10, hash: 'not-a-sha1' })).toThrow(/sha1/);
    expect(() => createOffer(USER, { deviceId: 'd1', fileName: '   ', size: 10, hash: sha1(Buffer.from('x')) })).toThrow(/fileName/);
    expect(() => createOffer(USER, { deviceId: '../evil', fileName: 'a.txt', size: 10, hash: sha1(Buffer.from('x')) })).toThrow(/deviceId/);
  });

  it('★ 发送端不能指定落盘路径：文件名只取 basename', () => {
    const USER = freshUser();
    const s = createOffer(USER, { deviceId: 'd1', fileName: '../../etc/passwd', size: 10, hash: sha1(Buffer.from('x')) });
    expect(s.fileName).toBe('passwd');
  });

  it('分片数由服务端按 size 计算（发送端不指定）', () => {
    const USER = freshUser();
    const s = createOffer(USER, { deviceId: 'd1', fileName: 'a.bin', size: TRANSFER_CHUNK_SIZE * 2 + 1, hash: sha1(Buffer.from('x')) });
    expect(s.chunks).toBe(3);
    expect(listTransfers(USER).length).toBe(1);
  });
});

describe('分片读写 · 大小与序号约束', () => {
  it('非末分片必须满 4MB；末片不得超过 4MB；序号越界拒绝', () => {
    const USER = freshUser();
    const s = createOffer(USER, { deviceId: 'd1', fileName: 'a.bin', size: TRANSFER_CHUNK_SIZE + 10, hash: sha1(Buffer.from('x')) });
    expect(() => writeChunk(USER, s.id, 0, Buffer.alloc(10))).toThrow(/非末分片/);
    expect(() => writeChunk(USER, s.id, 1, Buffer.alloc(TRANSFER_CHUNK_SIZE + 1))).toThrow(/末分片/);
    expect(() => writeChunk(USER, s.id, 5, Buffer.alloc(1))).toThrow(/序号/);
    expect(() => writeChunk(USER, s.id, 0, Buffer.alloc(0))).toThrow(/为空/);
    const r = writeChunk(USER, s.id, 0, Buffer.alloc(TRANSFER_CHUNK_SIZE, 1));
    expect(r.ok).toBe(true);
    expect(r.received).toBe(1);
    expect(readChunk(USER, s.id, 0)!.length).toBe(TRANSFER_CHUNK_SIZE);
    expect(readChunk(USER, s.id, 1)).toBeNull();
  });

  it('非法 id / 跨用户读取 → null（不泄露他人传输）', () => {
    const A = freshUser();
    const B = freshUser();
    const s = createOffer(A, { deviceId: 'd1', fileName: 'a.bin', size: 10, hash: sha1(Buffer.from('x')) });
    writeChunk(A, s.id, 0, Buffer.alloc(10, 7));
    expect(readChunk(B, s.id, 0)).toBeNull();
    expect(readChunk(A, '../../../etc/passwd', 0)).toBeNull();
  });
});

describe('acceptTransfer · 流式哈希校验', () => {
  it('分片齐全且 hash 一致 → verified=true，状态 completed，分片被清理', () => {
    const USER = freshUser();
    const payload = Buffer.concat([Buffer.alloc(TRANSFER_CHUNK_SIZE, 3), Buffer.from('tail-bytes')]);
    const s = createOffer(USER, { deviceId: 'd1', fileName: 'ok.bin', size: payload.length, hash: sha1(payload) });
    writeChunk(USER, s.id, 0, payload.subarray(0, TRANSFER_CHUNK_SIZE));
    writeChunk(USER, s.id, 1, payload.subarray(TRANSFER_CHUNK_SIZE));

    const r = acceptTransfer(USER, s.id);
    expect(r.verified).toBe(true);
    expect(r.hash).toBe(sha1(payload));
    expect(r.bytes).toBe(payload.length);
    expect(r.session.status).toBe('completed');
    expect(readChunk(USER, s.id, 0)).toBeNull();
  });

  it('hash 与声明不符 → verified=false，状态不置 completed（接收端据此重传）', () => {
    const USER = freshUser();
    const payload = Buffer.from('真实内容');
    const s = createOffer(USER, { deviceId: 'd1', fileName: 'bad.bin', size: payload.length, hash: sha1(Buffer.from('声明的另一个内容')) });
    writeChunk(USER, s.id, 0, payload);
    const r = acceptTransfer(USER, s.id);
    expect(r.verified).toBe(false);
    expect(r.session.status).toBe('receiving');
  });

  it('缺分片时 accept 抛错（不静默完成）', () => {
    const USER = freshUser();
    const payload = Buffer.alloc(TRANSFER_CHUNK_SIZE + 5, 9);
    const s = createOffer(USER, { deviceId: 'd1', fileName: 'gap.bin', size: payload.length, hash: sha1(payload) });
    writeChunk(USER, s.id, 0, payload.subarray(0, TRANSFER_CHUNK_SIZE));
    expect(() => acceptTransfer(USER, s.id)).toThrow(/尚未收到/);
  });
});

describe('cancelTransfer · 清理', () => {
  it('取消后分片与行都被清理；重复取消返回 false', () => {
    const USER = freshUser();
    const s = createOffer(USER, { deviceId: 'd1', fileName: 'c.bin', size: 10, hash: sha1(Buffer.from('x')) });
    writeChunk(USER, s.id, 0, Buffer.alloc(10, 1));
    expect(cancelTransfer(USER, s.id)).toBe(true);
    expect(listTransfers(USER).length).toBe(0);
    expect(readChunk(USER, s.id, 0)).toBeNull();
    expect(cancelTransfer(USER, s.id)).toBe(false);
  });
});
