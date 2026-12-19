import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { canManageAgent } from '../utils/agentManageable';

const read = (path: string) => readFileSync(resolve(__dirname, '../..', path), 'utf8');
const strip = (source: string) => source
  .replace(/\/\*[\s\S]*?\*\//g, ' ')
  .replace(/^[ \t]*\/\/.*$/gm, ' ')
  .replace(/<!--[\s\S]*?-->/g, ' ');

const STORE = strip(read('src/stores/agent.ts'));
const AGENTS = strip(read('src/views/Agents.vue'));
const DIALOG = strip(read('src/components/AgentEditDialog.vue'));
const PICKER = strip(read('src/components/chat/AgentPicker.vue'));

describe('平台智能体只读与隐藏', () => {
  it('canManageAgent 优先采用服务端判定，旧对象按平台/共享来源只读兜底', () => {
    expect(canManageAgent({ id: 'a1', canManage: false } as any)).toBe(false);
    expect(canManageAgent({ id: 'a2', canManage: true } as any)).toBe(true);
    expect(canManageAgent({ id: 'a3', isBuiltin: true } as any)).toBe(false);
    expect(canManageAgent({ id: 'a4', shared: true } as any)).toBe(false);
    expect(canManageAgent({ id: 'a5' } as any)).toBe(true);
    expect(canManageAgent(null)).toBe(true);
  });

  it('store 过滤隐藏项，并提供按用户设置隐藏/恢复的接口', () => {
    expect(STORE).toContain('const visibleAgents = computed(() => agents.value.filter((a) => !a.hidden))');
    expect(STORE).toMatch(/const chatAgents = computed\(\(\) => visibleAgents\.value\.filter/);
    expect(STORE).toContain('async function setAgentHidden(id: string, hidden: boolean)');
    expect(STORE).toContain('`/agents/${id}/visibility`');
    expect(STORE).toContain('fallbackVisibleAgentId()');
  });

  it('管理页按 canManage 收敛编辑/设计/删除，只读项提供查看与隐藏', () => {
    expect(AGENTS).toContain('v-if="canManageAgent(agent)"');
    expect(AGENTS).toContain(':icon="View"');
    expect(AGENTS).toContain('toggleAgentHidden(agent)');
    expect(AGENTS).toContain("selectedCategory === '__hidden__'");
    expect(AGENTS).toContain('<AgentReadonlyDetails');
    expect(AGENTS).not.toMatch(/v-if="!agent\.isDefault && !agent\.isBuiltin"[^>]*@click="remove/);
  });

  it('编辑弹窗只读项不渲染表单/保存/删除', () => {
    expect(DIALOG).toContain('<AgentEditForm');
    expect(DIALOG).toContain('v-if="canEdit"');
    expect(DIALOG).toContain('<AgentReadonlyDetails');
    expect(DIALOG).toContain('v-if="canDelete"');
    expect(DIALOG).toContain('v-if="canEdit" type="primary"');
  });

  it('会话选择器的自动选择不会落到已隐藏智能体', () => {
    expect(PICKER).toContain('agentStore.chatAgents.some');
    expect(PICKER).toContain('agentStore.selectedAgent?.id');
  });
});
