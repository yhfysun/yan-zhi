import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(__dirname, '..');
const route = readFileSync(resolve(ROOT, 'src/routes/tools.ts'), 'utf8');
const store = readFileSync(resolve(ROOT, '../../packages/ui/src/stores/tools.ts'), 'utf8');
const market = readFileSync(resolve(ROOT, '../../packages/ui/src/views/ToolMarket.vue'), 'utf8');
const agentForm = readFileSync(resolve(ROOT, '../../packages/ui/src/components/AgentEditForm.vue'), 'utf8');

describe('工具接口与界面必须区分后端工具和前端壳工具', () => {
  it('后端清单返回执行端与来源，不能只给“内置”', () => {
    expect(route).toContain('executionSide: toolExecutionSide(tool.name)');
    expect(route).toContain("executionSide: 'backend' as const");
    expect(route).toContain("source: 'api' as const");
  });

  it('工具页提供执行端筛选和明确标签', () => {
    expect(store).toContain('toolExecutionSide');
    expect(market).toContain('builtinSideFilter');
    expect(market).toContain('后端工具');
    expect(market).toContain('toolExecutionSideLabel');
    expect(market).toContain('frontend_shell');
    expect(market).toContain('由桌面/移动前端壳承接');
  });

  it('智能体挂载工具时也保留执行端提示', () => {
    expect(agentForm).toContain("toolExecutionSide(t.name) === 'frontend_shell'");
    expect(agentForm).toContain('tool-chip-side');
  });
});
