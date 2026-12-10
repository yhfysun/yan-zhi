import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

function source(relativePath: string): string {
  return readFileSync(new URL(relativePath, import.meta.url), 'utf8');
}

describe('computer-use chat integration', () => {
  it('聊天消息流渲染电脑操作面板并隐藏重复原始工具行', () => {
    const chat = source('../chat/ChatMessageList.vue');
    expect(chat).toContain('<ComputerUsePanel');
    expect(chat).toContain('v-if="computerUseGroups(vr.round).length"');
    expect(chat).toContain('v-show="!isComputerUseTool(tc)"');
    expect(chat).toContain('computerConfirmationKind');
  });

  it('接管期输入框与发送快捷键都被暂停状态拦截', () => {
    const input = source('../chat/ChatInputArea.vue');
    expect(input).toContain("const computerControlPaused = computed(() => computerUseStore.isPaused(store.currentConvId || ''))");
    expect(input).toContain(':disabled="currentConvArchived || computerControlPaused"');
    expect(input).toContain(':disabled="!canSubmit || computerControlPaused"');
    expect(input).toContain('function handleSendIntent()');
    expect(input).toContain("ElMessage.warning('AI 已暂停，请先在电脑操作面板交还控制')");
  });

  it('历史会话按需补拉电脑操作工具回执，供卡片还原状态', () => {
    const useChat = source('../../composables/chat/useChat.ts');
    expect(useChat).toContain('computerUseResultHydrating');
    expect(useChat).toContain("startsWith('computer_control_')");
    expect(useChat).toContain('store.fetchToolResult(conversationId, toolCall.id)');
  });
});
