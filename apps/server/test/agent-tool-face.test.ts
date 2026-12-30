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
  it('★ 所有内置智能体常驻挂载不超过 16 个', async () => {
    const { db } = await import('../src/db.js');
    const rows = db.prepare("SELECT id, builtin_tool_ids FROM agent WHERE id LIKE 'a_builtin_%' OR id = 'a_default_assistant'")
      .all() as Array<{ id: string; builtin_tool_ids?: string | null }>;
    expect(rows.length).toBeGreaterThan(20);
    for (const row of rows) {
      const ids: string[] = JSON.parse(row.builtin_tool_ids || '[]');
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
});
