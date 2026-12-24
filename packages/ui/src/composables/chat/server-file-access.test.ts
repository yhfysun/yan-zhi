import { describe, expect, it, vi } from 'vitest';
import {
  bytesToBase64Chunked,
  conversationFileStreamUrl,
  fileNameFromAnyPath,
  readConversationFileBase64,
  usesServerFileStorage,
} from './server-file-access';

describe('server-file-access', () => {
  it('Web 与移动端从服务器会话文件流读取，桌面端不走此通道', () => {
    expect(usesServerFileStorage('web')).toBe(true);
    expect(usesServerFileStorage('mobile')).toBe(true);
    expect(usesServerFileStorage('desktop')).toBe(false);
  });

  it('生成会话文件流地址并提取跨平台文件名', () => {
    expect(fileNameFromAnyPath('\\opt\\yan-zhi\\PixPin_1.png')).toBe('PixPin_1.png');
    expect(conversationFileStreamUrl('conv/1', '微信 图片.png'))
      .toBe('/api/conversations/conv%2F1/file-stream?name=%E5%BE%AE%E4%BF%A1%20%E5%9B%BE%E7%89%87.png');
  });

  it('按原始字节转 base64（分块，避免大文件爆栈）', () => {
    expect(bytesToBase64Chunked(new Uint8Array([1, 2, 3, 4]))).toBe('AQIDBA==');
  });

  it('下载服务器文件并转 base64', async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      status: 200,
      arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer,
      text: async () => '',
    })) as unknown as typeof fetch;

    await expect(readConversationFileBase64(
      'conv-1',
      '/opt/yan-zhi/uploads/PixPin.png',
      fetchImpl,
    )).resolves.toBe('AQIDBA==');
    expect(fetchImpl).toHaveBeenCalledWith(
      '/api/conversations/conv-1/file-stream?name=PixPin.png',
      expect.objectContaining({ headers: expect.any(Object) }),
    );
  });

  it('服务端读取失败时透出真实错误信息', async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: false,
      status: 404,
      arrayBuffer: async () => new ArrayBuffer(0),
      text: async () => JSON.stringify({ error: '文件不存在' }),
    })) as unknown as typeof fetch;

    await expect(readConversationFileBase64('conv-1', '/uploads/a.png', fetchImpl))
      .rejects.toThrow('文件不存在');
  });
});
