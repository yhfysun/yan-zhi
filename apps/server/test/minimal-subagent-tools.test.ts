import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const REPO = resolve(__dirname, '..', '..', '..');
const read = (path: string) => readFileSync(resolve(REPO, path), 'utf8');
const strip = (source: string) => source
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/^\s*\/\/.*$/gm, '');

const CALL_AGENT = strip(read('packages/core/src/tool/builtin/call-agent.ts'));
const PLAN_TASKS = strip(read('packages/core/src/tool/builtin/plan-tasks.ts'));
const LTM = strip(read('apps/server/src/llm-task-manager.ts'));
const PLAN_RUNNER = strip(read('apps/server/src/services/plan-runner.ts'));
const DB = strip(read('apps/server/src/db.ts'));
const PERM = strip(read('apps/server/src/tool-permission.ts'));

describe('子智能体最小工具注入', () => {
  it('call_agent 支持 tools / toolExclude', () => {
    expect(CALL_AGENT).toMatch(/tools:\s*\{[\s\S]*type:\s*'array'/);
    expect(CALL_AGENT).toMatch(/toolExclude:\s*\{/);
  });

  it('静态子智能体会再按本次任务解析工具子集', () => {
    expect(LTM).toMatch(/resolveSpecTools\(/);
    expect(LTM).toMatch(/toolExclude/);
    expect(LTM).toMatch(/builtin_tool_ids:\s*JSON\.stringify\(resolved\.pinned\)/);
  });

  it('plan_tasks 的任务项支持 tools / toolExclude', () => {
    expect(PLAN_TASKS).toMatch(/tools:\s*\{[\s\S]*type:\s*'array'/);
    expect(PLAN_TASKS).toMatch(/toolExclude:\s*\{/);
  });

  it('计划项保存工具子集并传给执行器', () => {
    expect(DB).toMatch(/tool_ids_json/);
    expect(DB).toMatch(/tool_exclude_json/);
    expect(PLAN_RUNNER).toMatch(/tool_ids_json/);
    expect(PLAN_RUNNER).toMatch(/toolExclude/);
  });

  it('route_agent 自动路由复用最小工具子集，并属于委派权限族', () => {
    expect(LTM).toMatch(/toolName === 'route_agent'/);
    expect(LTM).toMatch(/decideAgentRoute\(/);
    expect(LTM).toMatch(/resolveSpecTools\(\{/);
    expect(PERM).toMatch(/'call_agent',\s*'route_agent',\s*'spawn_subagent'/);
  });

  it('模式团队与系统智能体搜索接入执行面，搜索结果只在当前任务内可调用', () => {
    expect(LTM).toMatch(/toolName === 'team_list'/);
    expect(LTM).toMatch(/toolName === 'agent_search'/);
    expect(LTM).toMatch(/task\.discoveredAgents/);
    expect(LTM).toMatch(/listModeTeamAgentIds\(/);
    // ★ 2026-12-30 挂载即边界：团队/搜索工具不再无条件广播，改由 agent.builtin_tool_ids 挂载决定
    expect(LTM).toMatch(/SELECT builtin_tool_ids FROM agent/);
    expect(LTM).not.toMatch(/for \(const name of \['team_list', 'agent_search'\]\)/);
    expect(PERM).toMatch(/'list_sub_agents',\s*'team_list',\s*'agent_search'/);
  });
});
