import { describe, expect, it, vi } from 'vitest';
import {
  MAX_SHARED_ATTACHMENTS,
  MAX_SHARED_ATTACHMENT_BYTES,
  MAX_SHARED_TEXT_CHARS,
  ShareInboxController,
  buildSharedDraftText,
  normalizeSharedInboxPayload,
} from './share-inbox';

const pngDataUrl = 'data:image/png;base64,iVBORw0KGgo=';

function payload(overrides: Record<string, unknown> = {}) {
  return {
    id: 'share-1',
    text: '帮我看看这段内容',
    subject: '',
    receivedAt: 100,
    ignoredCount: 0,
    attachments: [],
    ...overrides,
  };
}

describe('normalizeSharedInboxPayload', () => {
  it('保留合法文本与图片附件', () => {
    const out = normalizeSharedInboxPayload(payload({
      attachments: [{
        name: 'screen.png',
        type: 'image/png',
        size: 8,
        dataUrl: pngDataUrl,
      }],
    }));

    expect(out?.text).toBe('帮我看看这段内容');
    expect(out?.attachments).toHaveLength(1);
    expect(out?.attachments[0].name).toBe('screen.png');
  });

  it('没有可读内容时拒绝整个分享', () => {
    expect(normalizeSharedInboxPayload(payload({ text: '', attachments: [] }))).toBeNull();
  });

  it('只有标题的分享仍然保留内容', () => {
    const out = normalizeSharedInboxPayload(payload({ text: '', subject: '一篇文章的标题' }));
    expect(out?.subject).toBe('一篇文章的标题');
  });

  it('文本超长时截断，避免外部 Intent 撑爆内存与上下文', () => {
    const out = normalizeSharedInboxPayload(payload({
      text: 'a'.repeat(MAX_SHARED_TEXT_CHARS + 200),
    }));

    expect(out?.text).toHaveLength(MAX_SHARED_TEXT_CHARS);
    expect(out?.truncatedText).toBe(true);
  });

  it('只接受白名单图片、合法 data URL 与大小限制', () => {
    const out = normalizeSharedInboxPayload(payload({
      text: '',
      ignoredCount: 2,
      attachments: [
        { name: '../evil.svg', type: 'image/svg+xml', size: 20, dataUrl: 'data:image/svg+xml;base64,PHN2Zz4=' },
        { name: 'fake.png', type: 'image/png', size: 20, dataUrl: 'https://evil.example/a.png' },
        { name: 'huge.png', type: 'image/png', size: MAX_SHARED_ATTACHMENT_BYTES + 1, dataUrl: pngDataUrl },
        { name: 'ok.webp', type: 'image/webp', size: 8, dataUrl: 'data:image/webp;base64,UklGRg==' },
      ],
    }));

    expect(out?.attachments.map((item) => item.name)).toEqual(['ok.webp']);
    expect(out?.ignoredCount).toBe(5);
  });

  it('附件数量有上限', () => {
    const one = { name: 'a.png', type: 'image/png', size: 8, dataUrl: pngDataUrl };
    const out = normalizeSharedInboxPayload(payload({
      text: '',
      attachments: Array.from({ length: MAX_SHARED_ATTACHMENTS + 3 }, (_, i) => ({
        ...one,
        name: `a-${i}.png`,
      })),
    }));

    expect(out?.attachments).toHaveLength(MAX_SHARED_ATTACHMENTS);
    expect(out?.ignoredCount).toBe(3);
  });
});

describe('buildSharedDraftText', () => {
  it('有正文时只预填正文，不替用户擅自补指令', () => {
    const out = normalizeSharedInboxPayload(payload({ text: '  原文  ' }))!;
    expect(buildSharedDraftText(out)).toBe('原文');
  });

  it('有标题和正文时同时保留，重复标题不重复插入', () => {
    const labeled = normalizeSharedInboxPayload(payload({ subject: '标题', text: '正文' }))!;
    const repeated = normalizeSharedInboxPayload(payload({ subject: '标题', text: '标题\n正文' }))!;
    expect(buildSharedDraftText(labeled)).toBe('标题\n\n正文');
    expect(buildSharedDraftText(repeated)).toBe('标题\n正文');
  });

  it('只有图片时给出可编辑的默认请求', () => {
    const out = normalizeSharedInboxPayload(payload({
      text: '',
      attachments: [{ name: 'screen.png', type: 'image/png', size: 8, dataUrl: pngDataUrl }],
    }))!;
    expect(buildSharedDraftText(out)).toBe('请分析我分享的内容。');
  });
});

describe('ShareInboxController', () => {
  it('同一分享 id 只投递一次，消费后清空待处理项', async () => {
    const onShare = vi.fn();
    const controller = new ShareInboxController({
      consume: async () => payload(),
      addListener: async (_event, listener) => {
        listener(payload());
        return { remove: async () => {} };
      },
    }, onShare);

    await controller.start();
    await controller.start();

    expect(onShare).toHaveBeenCalledTimes(1);
    expect(onShare.mock.calls[0][0].id).toBe('share-1');
  });

  it('非法分享不进入聊天，也不留下监听器', async () => {
    const onShare = vi.fn();
    const remove = vi.fn(async () => {});
    const controller = new ShareInboxController({
      consume: async () => payload({ text: '', attachments: [] }),
      addListener: async () => ({ remove }),
    }, onShare);

    await controller.start();
    await controller.stop();

    expect(onShare).not.toHaveBeenCalled();
    expect(remove).toHaveBeenCalledOnce();
  });
});
