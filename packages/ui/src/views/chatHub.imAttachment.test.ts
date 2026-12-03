import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SOURCE = readFileSync(resolve(__dirname, 'ChatHub.vue'), 'utf8');
const CONNECTIONS = readFileSync(resolve(__dirname, 'Connections.vue'), 'utf8');

describe('ChatHub IM 附件发送', () => {
  it('提供文件选择、20MB 前置校验和 base64 发送', () => {
    expect(SOURCE).toContain('ref="imFileInput"');
    expect(SOURCE).toContain("type=\"file\"");
    expect(SOURCE).toContain('file.size > 20 * 1024 * 1024');
    expect(SOURCE).toContain('readAsDataURL');
    expect(SOURCE).toContain('file: {');
  });

  it('图片与文件都显示为附件卡，不支持附件的渠道会被禁用', () => {
    expect(SOURCE).toContain('class="message-file"');
    expect(SOURCE).toContain('imFileSupported');
    expect(SOURCE).toContain("activeConnector.value?.provider === 'wechat-personal'");
    expect(SOURCE).toContain('当前渠道暂不支持附件');
  });

  it('运行状态抽屉不再把附件队列显示为空文本', () => {
    expect(CONNECTIONS).toContain('附件：');
    expect(CONNECTIONS).toContain('outboxPreview(item)');
  });
});
