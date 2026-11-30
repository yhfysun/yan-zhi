import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const USE_CHAT = readFileSync(resolve(__dirname, 'useChat.ts'), 'utf8');

describe('聊天输入区接收系统分享', () => {
  it('分享进入草稿后只预填，不绕过用户确认自动发送', () => {
    expect(USE_CHAT).toContain('useShareInboxStore');
    expect(USE_CHAT).toContain('shareInbox.take()');
    expect(USE_CHAT).toContain('uploadedFiles.value.push');
    expect(USE_CHAT).not.toMatch(/shareInbox[\s\S]{0,500}\bvoid send\(\)/);
  });

  it('已有草稿不被覆盖，分享正文接在后面', () => {
    expect(USE_CHAT).toMatch(
      /input\.value\s*=\s*input\.value\.trim\(\)[\s\S]{0,180}shared\.text/,
    );
  });

  it('被忽略或截断的外部内容给用户可见提示', () => {
    expect(USE_CHAT).toContain('ignoredCount');
    expect(USE_CHAT).toContain('truncatedText');
  });

  it('分享监听在附件状态初始化之后注册，冷启动不会踩 TDZ', () => {
    const attachmentsReady = USE_CHAT.indexOf('const uploadedFiles = ref');
    const watcherReady = USE_CHAT.indexOf('() => shareInbox.pending');
    expect(attachmentsReady).toBeGreaterThan(-1);
    expect(watcherReady).toBeGreaterThan(attachmentsReady);
  });
});
