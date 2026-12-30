import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MODE_AGENT_ID,
  MODE_AGENT_IDS,
  resolveModeAgentIdByMode,
} from '../src/services/mode-agent.js';

describe('主智能体跟随模式（用户输入框禁指定）', () => {
  it('办公与未知模式回落日常办公助手（已挂载 computer-use 工具）', () => {
    expect(resolveModeAgentIdByMode('office')).toBe(DEFAULT_MODE_AGENT_ID);
    expect(resolveModeAgentIdByMode('')).toBe(DEFAULT_MODE_AGENT_ID);
    expect(resolveModeAgentIdByMode('some-unknown-mode')).toBe(DEFAULT_MODE_AGENT_ID);
  });

  it('专业模式映射到对应固定主智能体', () => {
    expect(resolveModeAgentIdByMode('dev')).toBe('a_builtin_code_agent');
    expect(resolveModeAgentIdByMode('ops')).toBe('a_builtin_ops_agent');
    expect(resolveModeAgentIdByMode('sec')).toBe('a_builtin_sec_agent');
    expect(resolveModeAgentIdByMode('novel')).toBe('a_builtin_novel_agent');
    expect(resolveModeAgentIdByMode('learning')).toBe('a_builtin_learning_subject_coach');
  });

  it('★★ 前后端映射表来自 @yan-zhi/shared 唯一一份，不再各自维护', () => {
    const shared = readFileSync(
      resolve(process.cwd(), '../../packages/shared/src/mode-agents.ts'),
      'utf8',
    );
    const frontend = readFileSync(
      resolve(process.cwd(), '../../packages/ui/src/utils/modeAgent.ts'),
      'utf8',
    );
    const backend = readFileSync(resolve(process.cwd(), 'src/services/mode-agent.ts'), 'utf8');
    const keys = [...shared.slice(shared.indexOf('export const MODE_AGENT_IDS'), shared.indexOf('/** learning 模式允许'))
      .matchAll(/^\s{2}['"]?([a-z-]+)['"]?:\s*(?:'|DEFAULT_MODE_AGENT_ID)/gm)].map((m) => m[1]).sort();
    expect(keys).toEqual(Object.keys(MODE_AGENT_IDS).sort());
    expect(frontend).toContain("from '@yan-zhi/shared'");
    expect(backend).toContain("from '@yan-zhi/shared'");
    expect(frontend).not.toMatch(/^\s{2}office:\s*'/m);
    expect(backend).not.toMatch(/^\s{2}office:\s*'/m);
  });
});
