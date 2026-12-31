/**
 * 智能体首轮工具面 ≤16 + 分类按需激活 端到端守门（2026-12-30 第三轮）。
 *
 * 验证「常驻最小集 + 提示词/skill 声明分类 + tool_catalog 按需激活」整条链路，
 * 不依赖本机生产库（vitest 使用隔离的临时 DATA_DIR）。
 */
import { describe, it, expect, vi } from 'vitest';

vi.hoisted(() => {
  const os = require('node:os') as typeof import('node:os');
  const path = require('node:path') as typeof import('node:path');
  const fs = require('node:fs') as typeof import('node:fs');
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'yz-tool-face-'));
});

const CONV = 'tool-face-conv';

async function ensureConversation(): Promise<void> {
  const now = Date.now();
  const { db } = await import('../src/db.js');
  db.prepare("INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES ('guest', 'guest', 'test', ?)").run(now);
  db.prepare('INSERT OR IGNORE INTO conversation (id, user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
    .run(CONV, 'guest', 'tool face test', now, now);
}

describe('首轮工具面 ≤16 + 分类授权按需激活', () => {
  it('★ 所有内置智能体常驻挂载不超过 16 个（pageAgent 豁免：L0 闭环 11 + support 底座 17 = 26）', async () => {
    const { db } = await import('../src/db.js');
    const rows = db.prepare("SELECT id, builtin_tool_ids FROM agent WHERE id LIKE 'a_builtin_%' OR id = 'a_default_assistant'")
      .all() as Array<{ id: string; builtin_tool_ids?: string | null }>;
    expect(rows.length).toBeGreaterThan(20);
    for (const row of rows) {
      const ids: string[] = JSON.parse(row.builtin_tool_ids || '[]');
      if (row.id === 'a_builtin_page_agent') {
        // ★ 2026-12-31 工具面分级：pageAgent 常驻挂载 = L0 browser（11）+ support（17）。
        //   子智能体工具面只认 builtin_tool_ids（不走 toolAccess 扩展），L0/support 必须实挂。
        expect(ids.length, 'pageAgent 常驻挂载应为 L0+support=26').toBe(26);
        continue;
      }
      expect(ids.length, `${row.id} 常驻挂载 ${ids.length} > 16`).toBeLessThanOrEqual(16);
    }
  });

  it('★ 默认助手首轮模型工具面 ≤16，L0 常驻全在，未激活媒体类工具不出现', async () => {
    await ensureConversation();
    const { buildToolsForBackend } = await import('../src/llm-task-manager.js');
    const names = buildToolsForBackend('a_default_assistant', 'guest', { conversationId: CONV })
      .map((t: any) => t.function.name);
    expect(names.length).toBeLessThanOrEqual(16);
    expect(names).toContain('tool_catalog');
    expect(names).toContain('file_read');
    expect(names).toContain('call_agent');
    expect(names).not.toContain('api_video_generate');
  });

  it('★ tool_catalog 按授权分类列工具，未授权分类不暴露；activate 后下一轮可见', async () => {
    await ensureConversation();
    const { executeApiTool } = await import('../src/mcp/api-tool-executor.js');
    const { buildToolsForBackend } = await import('../src/llm-task-manager.js');

    const cats = await executeApiTool('tool_catalog', { action: 'categories' }, 'guest', 'a_default_assistant', undefined, CONV);
    const catBody = JSON.parse(cats.content?.[0]?.text || '{}');
    expect(catBody.text).toContain('media（媒体·音视频·图像）');
    expect(catBody.text).not.toContain('data（数据与本体）');

    const listed = await executeApiTool('tool_catalog', { action: 'list', category: 'media' }, 'guest', 'a_default_assistant', undefined, CONV);
    const listBody = JSON.parse(listed.content?.[0]?.text || '{}');
    expect(listBody.text).toContain('api_video_generate');

    const activated = await executeApiTool('tool_catalog', { action: 'activate', category: 'media' }, 'guest', 'a_default_assistant', undefined, CONV);
    const actBody = JSON.parse(activated.content?.[0]?.text || '{}');
    expect(actBody.activated.length).toBeGreaterThan(0);
    expect(actBody.availableTools).toContain('api_video_generate');

    const next = buildToolsForBackend('a_default_assistant', 'guest', { conversationId: CONV })
      .map((t: any) => t.function.name);
    expect(next).toContain('api_video_generate');
  });

  it('★ 系统提示词只注入分类薄目录，不列具体工具名', async () => {
    const { buildSystemPromptForBackend } = await import('../src/llm-task-manager.js');
    const prompt = buildSystemPromptForBackend('a_default_assistant', 'guest');
    expect(prompt).toContain('## 可用工具分类');
    expect(prompt).toContain('media（媒体·音视频·图像）');
    expect(prompt).toContain('tool_catalog');
    expect(prompt).not.toContain('api_video_generate');
  });

  it('★ pageAgent 工具面分级：L0+support 常驻，未激活族隐藏，activate 后恢复（2026-12-31）', async () => {
    await ensureConversation();
    const { buildToolsForBackend } = await import('../src/llm-task-manager.js');
    const { PAGE_AGENT_L0_BROWSER_TOOLS, PAGE_AGENT_PAGED_BROWSER_FAMILIES } = await import('@yan-zhi/shared');

    // 未激活态：L0 全在 + support 底座在 + tool_catalog 在；三个族全部隐藏
    // （includeUiTools=true：交互任务带前端在线，task_plan/image_analyze 等 UI 工具才进面）
    const base = buildToolsForBackend('a_builtin_page_agent', 'guest', {
      conversationId: CONV,
      includeUiTools: true,
      userContent: '帮我处理一个任务',
    }).map((t: any) => t.function.name);
    for (const l0 of PAGE_AGENT_L0_BROWSER_TOOLS) {
      expect(base, `L0 工具 ${l0} 必须常驻`).toContain(l0);
    }
    expect(base).toContain('tool_catalog');
    expect(base).toContain('task_plan');
    expect(base).toContain('file_read');
    for (const family of Object.values(PAGE_AGENT_PAGED_BROWSER_FAMILIES)) {
      for (const tool of family) {
        expect(base, `未激活族工具 ${tool} 不应出现在首轮工具面`).not.toContain(tool);
      }
    }

    // 泛化任务文本（12-30 回归场景）：L0 不能被 route 裁掉
    expect(base).toContain('browser_click');
    expect(base).toContain('browser_fill_form');

    // 激活 browser-work 族：下一轮 run_script / upload 出现，且其他族仍隐藏
    const { activateConversationToolNamespace } = await import('../src/services/conversation-tool-state.js');
    activateConversationToolNamespace(CONV, 'browser-work');
    const opened = buildToolsForBackend('a_builtin_page_agent', 'guest', {
      conversationId: CONV,
      includeUiTools: true,
      userContent: '帮我处理一个任务',
    }).map((t: any) => t.function.name);
    for (const tool of PAGE_AGENT_PAGED_BROWSER_FAMILIES['browser-work']) {
      expect(opened, `激活后 ${tool} 应恢复可见`).toContain(tool);
    }
    expect(opened, '未激活的 browser-automation 族仍隐藏').not.toContain('browser_run_recipe');
    expect(opened, '未激活的 browser-read 族仍隐藏').not.toContain('browser_get_dom');
  });

  it('★ tool_catalog list 支持分页：pageAgent 全量 browser 族可完整枚举（2026-12-31）', async () => {
    await ensureConversation();
    const { executeApiTool } = await import('../src/mcp/api-tool-executor.js');
    const { PAGE_AGENT_BROWSER_TOOLS } = await import('@yan-zhi/shared');
    // 翻完所有页收集工具，断言不重不漏覆盖全量 browser_*
    const seen = new Set<string>();
    let page = 1;
    let header = '';
    for (let i = 0; i < 20; i++) {
      const r = await executeApiTool('tool_catalog', { action: 'list', category: 'browser', page }, 'guest', 'a_builtin_page_agent', undefined, CONV);
      const body = JSON.parse(r.content?.[0]?.text || '{}');
      header = String(body.text || '');
      for (const m of header.matchAll(/^- ([a-z0-9_]+)/gim)) seen.add(m[1]);
      const totalPages = Number(header.match(/第 \d+\/(\d+) 页/)?.[1] || 1);
      if (page >= totalPages) break;
      page += 1;
    }
    expect(header, '分页头应存在').toMatch(/共 \d+ 个，第 \d+\/\d+ 页/);
    const missing = PAGE_AGENT_BROWSER_TOOLS.filter((n) => !seen.has(n));
    expect(missing, `分页枚举漏掉的 browser_* 工具：${missing.join(', ')}`).toEqual([]);
    // detail 能查到分页族内工具（detail 返回结构化 JSON：name/description/参数 schema）
    const detail = await executeApiTool('tool_catalog', { action: 'detail', toolName: 'browser_run_recipe' }, 'guest', 'a_builtin_page_agent', undefined, CONV);
    const detailBody = JSON.parse(detail.content?.[0]?.text || '{}');
    expect(detailBody.name).toBe('browser_run_recipe');
    expect(detailBody.found).toBe(true);
    expect(String(detailBody.description)).toContain('确定性配方');
  });
});
