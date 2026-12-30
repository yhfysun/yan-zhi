import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const PICKER = readFileSync(resolve(__dirname, 'ModeTeamPicker.vue'), 'utf8');
const INPUT = readFileSync(resolve(__dirname, 'ChatInputArea.vue'), 'utf8');
const STORE = readFileSync(resolve(__dirname, '../../stores/agentTeam.ts'), 'utf8');

describe('模式团队入口', () => {
  it('固定角色模式仍显示团队入口，只隐藏主智能体切换器', () => {
    expect(INPUT).toContain('<div v-if="!props.hideAgentBar" class="input-agent-bar">');
    expect(INPUT).toContain('<template v-if="!agentBarHidden">');
    expect(INPUT).not.toContain('<AgentPicker @select="onAgentSwitch" />');
    expect(INPUT).toContain('<ModeTeamPicker');
    expect(INPUT).toContain('@delegate="onTeamDelegate"');
    expect(INPUT).toContain('@use-tool="onTeamUseTool"');
  });

  it('团队面板展示当前成员、系统搜索与工具搜索', () => {
    expect(PICKER).toContain('当前模式团队');
    expect(PICKER).toContain('搜索系统智能体');
    expect(PICKER).toContain('搜索工具');
    expect(PICKER).toContain('本次使用');
    expect(PICKER).toContain('设为当前模式默认团队');
    expect(PICKER).toContain('contractTitle(member)');
    expect(PICKER).toContain('contractTitle(agent)');
    expect(PICKER).toContain('不适合');
    expect(PICKER).toContain('权限');
  });

  it('不打开弹层也主动加载当前模式团队，人数不会停在 0', () => {
    expect(PICKER).toContain('onMounted');
    expect(PICKER).toContain('loadTeam(activeMode.value, chatStore.currentConvId || \'\', true)');
  });

  it('团队操作走后端会话/模式成员接口，不在前端伪造挂载结果', () => {
    expect(STORE).toContain('/agent-teams/');
    expect(STORE).toContain('addConversationMember');
    expect(STORE).toContain('removeConversationMember');
    expect(STORE).toContain('addModeMember');
    expect(STORE).toContain('removeModeMember');
  });
});
