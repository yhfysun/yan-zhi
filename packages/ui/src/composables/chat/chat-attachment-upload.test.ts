import { describe, expect, it, vi } from 'vitest';
import {
  base64PayloadOf,
  storesChatAttachmentsOnServer,
  uploadChatAttachmentToServer,
} from './chat-attachment-upload';

describe('chat-attachment-upload', () => {
  it('Web 与移动端走服务端字节上传，桌面端仍走本地文件系统', () => {
    expect(storesChatAttachmentsOnServer('web')).toBe(true);
    expect(storesChatAttachmentsOnServer('mobile')).toBe(true);
    expect(storesChatAttachmentsOnServer('desktop')).toBe(false);
  });

  it('从 data URL 提取纯 base64，不把 data URL 前缀发给服务端', () => {
    expect(base64PayloadOf('data:image/png;base64,YWJj\nZA==')).toBe('YWJjZA==');
  });

  it('Web 附件调用会话服务器上传接口并返回服务器路径', async () => {
    const post = vi.fn(async () => ({
      data: {
        id: 'file-1',
        name: '微信图片.png',
        path: '/srv/data/uploads/微信图片.png',
      },
    }));

    const saved = await uploadChatAttachmentToServer(
      'conv-1',
      {
        name: '微信图片.png',
        size: 4,
        type: 'image/png',
        dataUrl: 'data:image/png;base64,YWJjZA==',
      },
      post as typeof import('../../api/client').api.post,
    );

    expect(post).toHaveBeenCalledWith('/conversations/conv-1/files/upload', {
      name: '微信图片.png',
      category: 'upload',
      base64: 'YWJjZA==',
    });
    expect(saved.path).toBe('/srv/data/uploads/微信图片.png');
  });

  it('服务端保存失败时透出真实错误，不伪装成成功', async () => {
    const post = vi.fn(async () => ({
      error: '落盘失败：EACCES',
      status: 500,
    }));

    await expect(uploadChatAttachmentToServer(
      'conv-1',
      {
        name: 'a.png',
        size: 4,
        type: 'image/png',
        dataUrl: 'data:image/png;base64,YWJjZA==',
      },
      post as typeof import('../../api/client').api.post,
    )).rejects.toThrow('落盘失败：EACCES');
  });
});
