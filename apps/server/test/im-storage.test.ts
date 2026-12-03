import { afterEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { dataDir } from '../src/db';
import {
  cleanupImAttachmentStorage,
  stageImOutboundFile,
} from '../src/services/im-storage';
import { resolveFile } from '../src/services/im/shared';

describe('IM 附件存储治理', () => {
  const userId = `storage_${randomUUID()}`;

  afterEach(async () => {
    await rm(join(dataDir, 'im-outbound', userId), { recursive: true, force: true });
    await rm(join(dataDir, 'im-attachments', userId), { recursive: true, force: true });
  });

  it('图片声明必须匹配真实魔数', async () => {
    await expect(resolveFile({
      name: 'fake.png',
      mimeType: 'image/png',
      kind: 'image',
      data: Buffer.from('not an image').toString('base64'),
    })).rejects.toThrow('图片内容与文件类型不匹配');
  });

  it('手动附件先落盘再返回可入队路径', async () => {
    const staged = await stageImOutboundFile({
      userId,
      connectorId: 'connector_storage',
      file: {
        name: '../报告.txt',
        mimeType: 'text/plain',
        kind: 'file',
        data: Buffer.from('report').toString('base64'),
      },
    });
    expect(staged.name).toBe('报告.txt');
    expect(staged.path).toContain(join('im-outbound', userId, 'connector_storage'));
    expect(await readFile(String(staged.path), 'utf8')).toBe('report');
  });

  it('清理超过保留期的附件并释放空间', async () => {
    const directory = join(dataDir, 'im-outbound', userId, 'connector_old');
    const path = join(directory, 'old.txt');
    await mkdir(directory, { recursive: true });
    await writeFile(path, 'old');
    const old = new Date(Date.now() - 45 * 24 * 60 * 60 * 1000);
    await utimes(path, old, old);

    const result = await cleanupImAttachmentStorage();
    expect(result.removed).toBeGreaterThanOrEqual(1);
    await expect(readFile(path)).rejects.toThrow();
  });
});
