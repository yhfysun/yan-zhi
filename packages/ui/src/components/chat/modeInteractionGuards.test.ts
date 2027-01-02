import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const inputSource = readFileSync(
  fileURLToPath(new URL('./ChatInputArea.vue', import.meta.url)),
  'utf8',
);
const pickerSource = readFileSync(
  fileURLToPath(new URL('./AgentPicker.vue', import.meta.url)),
  'utf8',
);
const useChatSource = readFileSync(
  fileURLToPath(new URL('../../composables/chat/useChat.ts', import.meta.url)),
  'utf8',
);

describe('固定角色工作台的聊天交互保护', () => {
  it('固定助手隐藏主智能体切换器，但保留模式团队入口', () => {
    expect(inputSource).toContain('computed(() => !!props.hideAgentBar || agentSwitchLocked.value)');
    expect(inputSource).not.toContain('agent-locked-badge');
    expect(inputSource).not.toContain('<AgentPicker @select="onAgentSwitch" />');
    expect(inputSource).toContain('v-if="!agentBarHidden"');
    expect(inputSource).toContain('<ModeTeamPicker');
  });

  it('AgentPicker 通过统一入口切换，并在模式变化时关闭旧弹层', () => {
    expect(pickerSource).toContain("emit('select', id)");
    expect(pickerSource).toContain('watch(activeMode');
    expect(pickerSource).not.toContain('agentStore.selectAgent(id)');
  });

  it('模式切换会关闭智能体编辑弹窗，固定模式也拒绝重新打开', () => {
    expect(useChatSource).toContain('当前工作台已绑定固定助手');
    expect(useChatSource).toContain('if (showAgentEdit.value)');
    expect(useChatSource).toContain('editingAgent.value = null');
  });

  it('程序化场景/默认助手归位不弹「已绑定固定助手」（2027-01-02 安全模式误报修复）', () => {
    // setScene / clearScene 属模式内程序化归位，不是用户手动换人：
    // 必须传 syncConv=false, fromModePreset=true，否则 isFixedAgentMode() 恒 true 会误弹提示。
    expect(useChatSource).toContain('onAgentSwitch(scene.agentId, false, true)');
    expect(useChatSource).toContain('onAgentSwitch(defAgent.id, false, true)');
  });
});
