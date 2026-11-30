import { beforeEach, describe, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { useShareInboxStore } from './shareInbox';

describe('share inbox store', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('排队一份分享后只能被聊天输入区消费一次', () => {
    const store = useShareInboxStore();
    store.enqueue({
      id: 'share-1',
      text: '原文',
      attachments: [{
        name: 'screen.png',
        size: 8,
        type: 'image/png',
        dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
      }],
      ignoredCount: 0,
      truncatedText: false,
    });

    expect(store.pending?.id).toBe('share-1');
    expect(store.take()?.attachments).toHaveLength(1);
    expect(store.pending).toBeNull();
    expect(store.take()).toBeNull();
  });

  it('新的分享覆盖尚未消费的旧分享，避免外部内容串台', () => {
    const store = useShareInboxStore();
    store.enqueue({ id: 'old', text: '旧内容', attachments: [], ignoredCount: 0, truncatedText: false });
    store.enqueue({ id: 'new', text: '新内容', attachments: [], ignoredCount: 0, truncatedText: false });

    expect(store.take()?.id).toBe('new');
  });
});
