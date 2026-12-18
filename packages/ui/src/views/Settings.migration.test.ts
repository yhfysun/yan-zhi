import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const here = __dirname;
const settings = readFileSync(resolve(here, 'Settings.vue'), 'utf8');
const models = readFileSync(resolve(here, 'Models.vue'), 'utf8');
const agents = readFileSync(resolve(here, 'Agents.vue'), 'utf8');
const skills = readFileSync(resolve(here, 'skill-market/LocalSkillMarket.vue'), 'utf8');
const tools = readFileSync(resolve(here, 'ToolMarket.vue'), 'utf8');

const LEGACY_PANES = [
  'general',
  'shortcuts',
  'skin',
  'pet',
  'models',
  'gateway',
  'skills',
  'tools',
  'data',
  'userhooks',
  'extensions',
  'localip',
  'marketplace',
  'lan',
  'shared',
  'verification',
  'memory',
  'voicepack',
  'localmodel',
  'logs',
  'about',
];

describe('设置弹窗迁移到独立设置页', () => {
  it('旧弹窗的全部菜单都已迁移为独立设置页分页', () => {
    for (const pane of LEGACY_PANES) {
      expect(settings, `缺少旧菜单分页: ${pane}`).toContain(`name="${pane}"`);
    }
  });

  it('旧的独立管理视图复用原组件，不重写表单和操作逻辑', () => {
    for (const file of ['Models.vue', 'Agents.vue', 'skill-market/LocalSkillMarket.vue', 'ToolMarket.vue']) {
      expect(settings, `设置内未懒加载真实管理页: ${file}`).toContain(`import('./${file}')`);
    }
    expect(settings).toContain('loadingComponent: SettingsFeatureLoading');
    expect(settings).toContain('delay: 0');
    expect(settings).toMatch(/class="settings-feature-pane/);
    for (const panel of ['ModelsPanel', 'AgentsPanel', 'LocalSkillMarketPanel', 'ToolMarketPanel']) {
      expect(settings, `设置内未渲染真实管理组件: ${panel}`).toContain(`<${panel} />`);
    }
  });

  it('管理页顶部操作与表单按钮随组件一起迁移', () => {
    for (const action of ['本地模型商城', '新增平台', '管理模型']) {
      expect(models, `模型服务缺少操作: ${action}`).toContain(action);
    }
    for (const action of ['候选池', '新建智能体']) {
      expect(agents, `智能体缺少操作: ${action}`).toContain(action);
    }
    for (const action of ['新增 Skill', 'Markdown 导入', '文件夹导入', '压缩包导入']) {
      expect(skills, `技能缺少操作: ${action}`).toContain(action);
    }
    for (const tab of ['内置工具', '联网调研', '自定义工具', 'MCP 服务', '远程工具商城']) {
      expect(tools, `工具与连接缺少功能入口: ${tab}`).toContain(tab);
    }
  });

  it('移动端使用分组内子分页，保留设置上下文和返回层级', () => {
    for (const tab of [
      "{ name: 'models', label: '模型服务' }",
      "{ name: 'agents', label: '智能体' }",
      "{ name: 'skills', label: '技能' }",
      "{ name: 'tools', label: '工具' }",
      "{ name: 'skin', label: '皮肤' }",
    ]) {
      expect(settings, `移动端缺少设置子分页: ${tab}`).toContain(tab);
    }
  });
});
