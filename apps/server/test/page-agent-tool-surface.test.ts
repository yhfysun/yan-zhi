/**
 * pageAgent 主能力工具面守门（2026-12-30）
 *
 * 根因：挂载边界收口后 pageAgent 跳过命名空间分页，但 66 个挂载在动态路由阶段
 * 按任务文本相关性裁剪；泛化任务文本（如「帮我处理一个任务」）会让 browser_* 归零，
 * 专用智能体的主工作面消失。2026-12-30 先用最小保底名单兜底；
 * 2027-01-01 接线 L0/三族命名空间分页后，分级由分页控制，相关性路由不再二次裁剪。
 *
 * 纯函数保底行为由 tool-router.test.ts 穷举；本文件钉住 buildToolsForBackend 的接线，
 * 不依赖本机生产库（vitest 使用隔离的临时 DATA_DIR）。
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const managerSrc = readFileSync(
  resolve(process.cwd(), 'src/llm-task-manager.ts'),
  'utf8',
);

describe('pageAgent 主能力保底接线', () => {
  it('仅对 pageAgent 传入 browser_* 最小保底名单，不广播给其它智能体', () => {
    expect(managerSrc).toMatch(/const PAGE_AGENT_MINIMUM_BROWSER_TOOLS = \[/);
    for (const name of [
      'browser_click', 'browser_type', 'browser_get_page_content', 'browser_get_tabs',
      'browser_wait_for', 'browser_screenshot', 'browser_new_tab', 'browser_run_page_operation',
    ]) {
      expect(managerSrc, name).toContain(`'${name}'`);
    }
    expect(managerSrc).toMatch(/minimumTools:\s*agentId === PAGE_AGENT_ID \? PAGE_AGENT_MINIMUM_BROWSER_TOOLS : undefined/);
    expect(managerSrc).toMatch(/tokenBudget:\s*agentId === PAGE_AGENT_ID \? 6000 : undefined/);
    expect(managerSrc).toMatch(/enabled:\s*!!opts\?\.conversationId/);
    expect(managerSrc).toMatch(/residentNames:\s*isPageAgent \? PAGE_AGENT_RESIDENT_PRESENTATION_NAMES : undefined/);
    expect(managerSrc).toMatch(/threshold:\s*isPageAgent \? 200 : undefined/);
  });
});
