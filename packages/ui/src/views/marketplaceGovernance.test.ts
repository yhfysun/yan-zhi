import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (path: string) => readFileSync(resolve(__dirname, '../..', path), 'utf8');
const strip = (source: string) => source
  .replace(/\/\*[\s\S]*?\*\//g, ' ')
  .replace(/^[ \t]*\/\/.*$/gm, ' ')
  .replace(/<!--[\s\S]*?-->/g, ' ');

const AGENTS = strip(read('src/views/Agents.vue'));
const SKILLS = strip(read('src/views/skill-market/LocalSkillMarket.vue'));
const SKILL_HOME = strip(read('src/views/skill-market/MarketplaceCards.vue'));
const TOOLS = strip(read('src/views/ToolMarket.vue'));
const WORKSPACE = strip(read('src/views/admin/WorkspaceAdmin.vue'));
const AGENT_FORM = strip(read('src/components/AgentEditForm.vue'));

describe('商城职责分层', () => {
  it('企业管理员在企业空间创建商城并控制官方默认商城', () => {
    expect(WORKSPACE).toContain("activeTab === 'store'");
    expect(WORKSPACE).toContain('officialMarketplaceEnabled');
    expect(WORKSPACE).toContain('marketplaceHubApi.createChannel');
    expect(WORKSPACE).toContain('marketplaceHubApi.deleteChannel');
  });

  it('智能体、Skill、工具都从官方/企业商城拉取副本，并可推送自建项', () => {
    expect(AGENTS).toContain('marketplaceHubApi.listChannels');
    expect(AGENTS).toContain('marketplaceHubApi.submitItem');
    expect(AGENTS).toContain('marketplaceHubApi.pull');
    expect(SKILLS).toContain('marketplaceHubApi.submitItem');
    expect(SKILL_HOME).toContain('marketplaceHubApi.listChannels');
    expect(TOOLS).toContain('marketplaceHubApi.pull');
    expect(TOOLS).toContain('marketplaceHubApi.submitItem');
  });

  it('官方商城支持单条隐藏与整个商城隐藏', () => {
    expect(AGENTS).toContain('toggleMarketChannelHidden');
    expect(AGENTS).toContain('toggleMarketItemHidden');
    expect(SKILL_HOME).toContain('toggleChannelHidden');
    expect(TOOLS).toContain('toggleChannelHidden');
    expect(TOOLS).toContain('toggleHubItemHidden');
  });

  it('官方商城发布入口只对超级管理员开放', () => {
    expect(AGENT_FORM).toContain('!authStore.authRequired || authStore.isSuperAdmin');
    expect(SKILLS).toContain('return authStore.isSuperAdmin');
    expect(TOOLS).toContain('return authStore.isSuperAdmin');
  });
});
