/**
 * 模式 ↔ 主智能体全链路一致性守门（2026-12-30 全链路收口）。
 *
 * 现场：办公模式卡片头显示「全科学习陪练」，实际执行「日常办公助手」。
 * 根因是前端存档/选人/会话恢复/消息头各自读 agentStore.selectedId 或落库快照，
 * 与后端「主智能体完全跟随模式」口径冲突。本测试钉住所有前端入口均已归位。
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const UI_SRC = resolve(__dirname, '..');
const read = (p: string) => readFileSync(resolve(UI_SRC, p), 'utf8');
const strip = (s: string) =>
  s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');

describe('前端主智能体跟随模式 · 全入口收口', () => {
  it('★★★ 所有模式禁用手动指定智能体（含 office）', () => {
    const modeSrc = strip(read('stores/mode.ts'));
    expect(modeSrc).toMatch(/export function isFixedAgentMode\([^)]*\): boolean \{\s*return true;/);
    const input = strip(read('components/chat/ChatInputArea.vue'));
    expect(input).toContain('agentSwitchLocked.value');
  });

  it('★★★ App.vue 启动归位存量存档，切模式只规范落盘 agent', () => {
    const app = strip(read('App.vue'));
    expect(app).toContain('function normalizePersistedModeAgents()');
    expect(app).toContain('normalizePersistedModeAgents();');
    expect(app).toContain('resolveAllowedModeAgentId(key, val?.agent)');
    expect(app).toContain('ctx[old] = { conv: chatStore.currentConvId || \'\', agent: resolveModeAgentIdByMode(old) }');
    // 固定角色收敛不再只限于旧 FIXED_AGENT_MODE_KEYS
    expect(app).not.toContain('if (!modeModule.isFixedAgentMode(m) || availableAgentIds.length === 0) return;');
  });

  it('★★★ 会话创建/修改不采信 selectedId 与外部串台 agentId', () => {
    const chat = strip(read('stores/chat.ts'));
    expect(chat).toContain('resolveAllowedModeAgentId(activeMode.value, opts?.agentId)');
    expect(chat).toContain('resolveAllowedModeAgentId(convMode, patch.agentId)');
    expect(chat).not.toContain('agentId = agentStore.selectedId || agentStore.selectedAgent?.id');
  });

  it('★★★ 唯一切换入口 onAgentSwitch 与会话恢复 applyConvAgent 均归位', () => {
    const useChat = strip(read('composables/chat/useChat.ts'));
    expect(useChat).toContain('resolveAllowedModeAgentId(activeMode.value, id)');
    expect(useChat).toContain('agentStore.selectAgent(effectiveId)');
    expect(useChat).toContain('resolveAllowedModeAgentId(mode, conv?.agentId)');
  });

  it('★★★ 卡片头/任务结果标签以模式主智能体为最终权威（存量污染数据显示即校正）', () => {
    const list = strip(read('components/chat/ChatMessageList.vue'));
    expect(list).toContain('resolveAllowedModeAgentId(mode, msg.agentId)');
    expect(list).toContain('resolveAllowedModeAgentId(mode, conv.agentId)');
    expect(list).toContain('resolveModeAgentIdByMode(mode)');
    expect(list).not.toContain('agentStore.selectedAgent as any');
  });
});
