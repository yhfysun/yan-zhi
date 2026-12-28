/**
 * 会话分叉（/fork，WorkBuddy Fork 对标）**行为级**集成测试（2026-12-15）。
 *
 * 套路继承 conversation-lifecycle.test.ts（先读它的头注）：
 * 真 express + 真 sqlite（sql.js）走完整 HTTP 链路；auth mock 注入身份。
 *
 * 被测语义：
 * ① 全量分叉：新会话复制原会话配置 + 全部消息，title 带「（分叉）」，source='fork'，
 *    title_source=NULL（固定标题，首轮发送不重算覆盖「（分叉）」）；
 * ② 从任意轮分叉：只复制到 fromMessageId（含）；点不存在/不属于本会话 → 400；
 * ③ provider_state_json 不复制（上个 provider 的私有会话状态不能跨对话续用）；
 * ④ 分叉会话的 source_meta_json.forkedFrom 指回原会话。
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import express from 'express';
import type { Server } from 'node:http';
import { openSqlite } from '../src/services/sqlite-driver.js';

const hoisted = vi.hoisted(() => {
  process.env.YZ_TEST_FORCE_SQLJS = '1';
  return {
    conn: null as any,
    testUser: 'u_fork',
    messageListCols: 'id, conversation_id, user_id, role, content, tokens, created_at',
  };
});

vi.mock('../src/auth.js', () => ({
  authMiddleware: (req: any, _res: any, next: () => void) => {
    req.user = { userId: hoisted.testUser };
    next();
  },
  isLoopbackRequest: () => true,
}));
vi.mock('../src/db.js', () => ({
  dataDir: '/tmp/yz-test-data',
  get db() { return hoisted.conn; },
  MESSAGE_LIST_COLS: hoisted.messageListCols,
  clearMessageSummaries: () => {},
  listMessageSummaries: () => [],
  deleteMessageSummariesAfter: () => 0,
  hasSqliteVec: false,
}));
vi.mock('../src/llm-task-manager.js', () => ({
  buildSystemPromptForBackend: () => '',
  buildToolsForBackend: () => [],
  setRunningTaskPermissionMode: () => {},
  compressConversationNow: async () => ({}),
}));
vi.mock('../src/tool-permission.js', () => ({ normalizePermissionMode: (v: string) => v || 'default' }));
vi.mock('../src/services/task-plan-file.js', () => ({ writeTaskPlanFile: () => {} }));
vi.mock('../src/services/workflow-tool-registry.js', () => ({
  WF_TOOL_PREFIX: 'wf_',
  MAX_WF_TOOLS_PER_CONVERSATION: 20,
}));
vi.mock('../src/services/path-guard.js', () => ({ clearAuthorization: () => {} }));

const { db: conn } = await openSqlite(':memory:');
hoisted.conn = conn;
const { default: conversationsRouter } = await import('../src/routes/conversations.js');

const app = express();
app.use(express.json());
app.use('/api/conversations', conversationsRouter);

let server: Server | null = null;
let base = '';

function seed() {
  conn.exec(`
    CREATE TABLE IF NOT EXISTS conversation (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL, title TEXT NOT NULL,
      agent_id TEXT, platform_id TEXT, model_id TEXT, space_id TEXT,
      mcp_servers_json TEXT DEFAULT '[]', skill_ids_json TEXT DEFAULT '[]',
      system_prompt TEXT, pinned INTEGER DEFAULT 0,
      title_source TEXT DEFAULT 'auto', permission_mode TEXT DEFAULT 'readonly', execution_profile TEXT,
      mode TEXT DEFAULT 'office', modes_json TEXT,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
      archived_at INTEGER, deleted_at INTEGER, last_activity_at INTEGER,
      task_plan_json TEXT, source TEXT, source_meta_json TEXT, task_type TEXT
    );
    CREATE TABLE IF NOT EXISTS message (
      id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, user_id TEXT NOT NULL,
      role TEXT NOT NULL, content TEXT,
      tool_calls_json TEXT, tool_call_id TEXT, reasoning_content TEXT,
      provider_state_json TEXT, system_prompt_snapshot TEXT, tokens INTEGER DEFAULT 0,
      parent_tool_call_id TEXT, sub_agent_id TEXT, sub_agent_name TEXT,
      sub_agent_depth INTEGER, data_view_json TEXT, created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS message_summary (
      id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, user_id TEXT,
      message_ids_json TEXT, summary TEXT, tokens INTEGER, created_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS task_plan_item (
      id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL,
      step_id TEXT, title TEXT, status TEXT, note TEXT, updated_at INTEGER
    );
  `);
  const now = Date.now();
  conn.prepare(
    "INSERT INTO conversation (id, user_id, title, platform_id, model_id, mode, created_at, updated_at, last_activity_at) VALUES ('c_src', ?, '原会话', 'p1', 'm1', 'office', ?, ?, ?)",
  ).run(hoisted.testUser, now, now, now);
  const m = conn.prepare(
    'INSERT INTO message (id, conversation_id, user_id, role, content, provider_state_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  );
  m.run('m_src_1', 'c_src', hoisted.testUser, 'user', '第一问', '{"providerSession":"secret-1"}', now);
  m.run('m_src_2', 'c_src', hoisted.testUser, 'assistant', '第一答', '{"providerSession":"secret-2"}', now + 1);
  m.run('m_src_3', 'c_src', hoisted.testUser, 'user', '第二问', null, now + 2);
}

async function req(method: string, path: string, body?: any): Promise<{ status: number; body: any }> {
  const res = await fetch(`${base}/api/conversations${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let parsed: any;
  try { parsed = JSON.parse(text); } catch { parsed = { __raw: text.slice(0, 300) }; }
  return { status: res.status, body: parsed };
}

const msgCount = (cid: string) =>
  (conn.prepare('SELECT COUNT(*) AS n FROM message WHERE conversation_id = ?').get(cid) as any).n as number;

beforeAll(async () => {
  seed();
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => {
      const addr = server!.address() as { port: number };
      base = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

afterAll(async () => {
  await new Promise<void>((resolve) => server?.close(() => resolve()));
});

describe('POST /api/conversations/:id/fork', () => {
  it('全量分叉：复制配置与全部消息，标题带「（分叉）」，source=fork，title_source=NULL（不再自动生成），forkedFrom 指回原会话', async () => {
    const r = await req('POST', '/c_src/fork');
    expect(r.status).toBe(200);
    const conv = r.body.data.conversation;
    expect(conv.title).toBe('原会话（分叉）');
    expect(conv.source).toBe('fork');
    expect(conv.title_source).toBeNull();
    expect(JSON.parse(conv.source_meta_json).forkedFrom).toBe('c_src');
    expect(conv.platform_id).toBe('p1');
    expect(conv.model_id).toBe('m1');
    expect(msgCount(conv.id)).toBe(3);
    expect(msgCount('c_src')).toBe(3); // 原会话不动
  });

  it('从任意轮分叉：只复制到该条消息（含）', async () => {
    const r = await req('POST', '/c_src/fork', { fromMessageId: 'm_src_2' });
    expect(r.status).toBe(200);
    expect(r.body.data.copiedMessages).toBe(2);
    expect(msgCount(r.body.data.conversation.id)).toBe(2);
  });

  it('provider_state_json 不复制（跨对话续用必然错乱）', async () => {
    const r = await req('POST', '/c_src/fork', { fromMessageId: 'm_src_1' });
    const rows = conn.prepare(
      'SELECT provider_state_json FROM message WHERE conversation_id = ?',
    ).all(r.body.data.conversation.id) as any[];
    expect(rows.length).toBe(1);
    expect(rows[0].provider_state_json).toBeNull();
  });

  it('分叉点消息不存在或不属于该会话 → 400', async () => {
    const r1 = await req('POST', '/c_src/fork', { fromMessageId: 'm_no' });
    expect(r1.status).toBe(400);
    // 别人的会话 404（本测试只有一个用户，用不存在的会话 id 代表越权路径）
    const r2 = await req('POST', '/c_missing/fork');
    expect(r2.status).toBe(404);
  });
});
