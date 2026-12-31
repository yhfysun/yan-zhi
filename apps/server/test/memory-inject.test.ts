/**
 * 记忆注入集成测试 —— 验证完整链路：
 *   createTask(userContent) → runReActLoop → retrieveRelevantMemories →
 *   formatMemoryContext → system prompt 注入 → systemPromptSnapshot 可见
 *
 * 同时覆盖 memory-service 的：
 *   - 向量检索（余弦相关性 + MIN_REL 下限过滤）
 *   - 降级检索（embedding 不可用 → 词面命中，零命中不注入）
 *   - 语义去重（余弦 > 0.92 保留分高者）
 *   - 命中反馈（last_used_at 刷新 + use_count 递增）
 *   - 无关查询不注入噪声
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ChatChunk } from '@yan-zhi/shared';

const hoisted = vi.hoisted(() => {
  const messages: any[] = [];
  const platforms: Record<string, any> = {
    p_test: { id: 'p_test', user_id: 'u_test', name: '测试平台', protocol: 'openai', api_url: 'http://localhost:8080', headers_json: '{}', status: 1 },
  };
  const models: Record<string, any> = {
    'agnes-2.5-flash': { id: 'agnes-2.5-flash', platform_id: 'p_test', user_id: 'u_test', model_id: 'agnes-2.5-flash', alias: 'Agnes Flash', type: 'llm', context_window: 8000, capabilities_json: '[]', enabled: 1 },
  };
  const agents: Record<string, any> = {
    'a_default_assistant': { id: 'a_default_assistant', name: '默认助手', description: '通用助手', system_prompt: '你是言智智能助手。', temperature: 0.7, max_tokens: 2048, top_p: 1.0, platform_id: 'p_test', model_id: 'agnes-2.5-flash', builtin_tool_ids: '[]', custom_tool_ids: null, skill_ids: null, sub_agent_ids: null, type: 'harness', config_json: '{}' },
  };
  const conversations: Record<string, any> = {};
  // 可变 app_config 存储（验证 enabled=false 关闭注入路径）
  const appConfig: Record<string, string> = {};
  // ★ 2026-10-12 P2：内容寻址 blob 表（快照去重：合成消息正文/工具 schema 存哈希引用）
  const blobs = new Map<string, string>();

  // ── 内存 memory 表 ──
  const memories: any[] = [];
  // 受控 embedding mock：按关键词返回固定向量（深色主题→[1,0,0]，工作流→[0,1,0]），可返回 null 模拟降级
  let embedMode: 'theme' | 'workflow' | 'none' = 'theme';

  function noop() { return { get: () => undefined, all: () => [], run: () => {} }; }

  const db = {
    prepare(sql: string): any {
      if (/FROM\s+platform/i.test(sql)) {
        return { get: (...p: any[]) => platforms[p[0]], all: () => [], run: () => {} };
      }
      if (/FROM\s+model/i.test(sql)) {
        return { get: (...p: any[]) => models[p[0]], all: () => [], run: () => {} };
      }
      if (/FROM\s+agent/i.test(sql)) {
        return { get: (...p: any[]) => agents[p[0]], all: () => [], run: () => {} };
      }
      if (/FROM\s+app_config/i.test(sql)) {
        return {
          get: (key: string) => (appConfig[key] !== undefined ? { value: appConfig[key] } : undefined),
          all: () => [],
          run: () => {},
        };
      }
      // memory-service 的候选加载（含 COALESCE use_count）
      if (/FROM\s+memory\b/i.test(sql) && /^SELECT/i.test(sql.trim())) {
        return {
          get: () => undefined,
          all: (...p: any[]) => memories.filter((m) => m.user_id === p[0]),
          run: () => {},
        };
      }
      // bumpMemoryUsage：UPDATE ... WHERE id IN (...)
      if (/UPDATE\s+memory\s+SET\s+last_used_at/i.test(sql)) {
        return {
          get: () => undefined, all: () => [],
          run: (...p: any[]) => {
            const ts = p[0];
            const ids: string[] = p.slice(1);
            for (const m of memories) {
              if (ids.includes(m.id)) {
                m.last_used_at = ts;
                m.use_count = (m.use_count || 0) + 1;
              }
            }
          },
        };
      }
      if (/FROM\s+message/i.test(sql) && !sql.includes('parent_tool_call_id')) {
        return {
          get: () => undefined,
          all: (...p: any[]) => messages.filter((m) => m.conversation_id === p[0]).sort((a, b) => a.created_at - b.created_at),
          run: () => {},
        };
      }
      if (/FROM\s+message/i.test(sql) && sql.includes('parent_tool_call_id')) {
        return {
          get: () => undefined,
          all: (...p: any[]) => messages.filter((m) => m.conversation_id === p[0] && m.parent_tool_call_id === p[1]),
          run: () => {},
        };
      }
      if (/FROM\s+conversation/i.test(sql)) {
        return { get: (...p: any[]) => conversations[p[0]] || { agent_id: 'a_default_assistant' }, all: () => [], run: () => {} };
      }
      if (/INSERT\s+INTO\s+message/i.test(sql)) {
        return {
          get: () => undefined, all: () => [],
          run: (...p: any[]) => {
            // ★ 列序与 llm-task-manager 的 INSERT 对齐（734a2947 起第 9 列是 provider_state_json，
            //   system_prompt_snapshot 顺移到第 10 列）：按列名取位，别再按固定下标硬编码。
            const cols = ['id', 'conversation_id', 'user_id', 'role', 'content', 'tool_calls_json', 'tool_call_id',
              'reasoning_content', 'provider_state_json', 'system_prompt_snapshot', 'tokens',
              'parent_tool_call_id', 'sub_agent_id', 'sub_agent_name', 'sub_agent_depth', 'created_at'];
            const row: any = { };
            cols.forEach((c, i) => { row[c] = p[i]; });
            messages.push(row);
          },
        };
      }
      if (/INSERT\s+OR\s+IGNORE\s+INTO\s+snapshot_blob/i.test(sql)) {
        return { get: () => undefined, all: () => [], run: (...p: any[]) => { blobs.set(String(p[0]), String(p[2])); } };
      }
      if (/FROM\s+snapshot_blob/i.test(sql)) {
        return { get: (h: string) => (blobs.has(h) ? { content: blobs.get(h) } : undefined), all: () => [], run: () => {} };
      }
      return noop();
    },
    exec: () => {},
    pragma: () => {},
  };

  // ── mock LlmClient：直接回复 ──
  const llmChunksQueue: ChatChunk[][] = [];
  const capturedSystemPrompts: string[] = [];
  class MockLlmClient {
    constructor(private platform: any, private model: any) {}
    async *chatStream(_messages: any[], _options?: any): AsyncGenerator<ChatChunk> {
      const sysMessages = _messages.filter((m: any) => m.role === 'system');
      if (sysMessages.length) capturedSystemPrompts.push(sysMessages.map((m: any) => m.content || '').join('\n\n'));
      const chunks = llmChunksQueue.shift() || [{ delta: { content: '好的。' } }];
      for (const c of chunks) yield c;
    }
    get supportsEmbeddings() { return false; }
  }

  class MockContextWindow {
    constructor(private w: number, private r: number) {}
    /**
     * ★★★ 2026-09-29 修：mock 必须提供 `forContextWindow` 静态方法。
     *
     * 背景：主链路改用 `ContextWindow.forContextWindow(...)`（把模型上下文窗口换算成触发阈值）
     * 后，这个**白名单式 mock** 只提供了 `new ContextWindow()` 的实例方法 →
     * `forContextWindow is not a function` → 任务一启动就 failed。
     *
     * ★ 教训（值得写进测试基建约定）：`vi.mock('@yan-zhi/core', () => ({
  // 2026-12 补：tool-juice（juiceMessages）进主链路；白名单 mock 不同步 →
  //   `No "juiceMessages" export is defined on the "@yan-zhi/core" mock`。透传实现。
  juiceMessages: (ms: any[]) => ({ messages: ms, stats: [] }),
  capStaleReasoning: (ms: any[]) => ms,
  // repo-map（经 llm-task-manager import）模块加载期 loadTsCompiler() 预热 + parseWithTs 提符号；白名单 mock 必须同步补
  loadTsCompiler: async () => null,
  parseWithTs: () => null,...}))` 这种
     *   **手工白名单**极其脆弱 —— 生产代码每加一个导出，所有踩到它的测试就会**静默失同步**
     *   （表现为"任务 failed"，看不出是 mock 缺字段）。看到这类失败先查 mock 清单，别查业务逻辑。
     */
    static forContextWindow(_ctxWin: number, keepRecent = 6) { return new MockContextWindow(8000, keepRecent); }
    /** 2026-10-02 补：context-view 改用 forBudget（可用预算 = 窗口 − 输出预留）。
     *  ★ 与 forContextWindow 同理 —— 白名单 mock 必须同步，否则 `forBudget is not a function`
     *    会让任务一启动就 failed，完全看不出是 mock 缺字段。 */
    static forBudget(_usable: number, keepRecent = 6, keepFirst = 0) { return new MockContextWindow(8000, keepRecent); }
    /** 2026-10-02 补：context-view 用它算压缩后 token（白名单 mock 必须同步）。 */
    tokenCount(_m: any[]) { return 0; }
    needsCompression(_m: any[]) { return false; }
    compress(m: any[]) { return m; }
    setSummaryModel(_p: any, _m: any) {}
    /** ★ 2026-10-18 摘要记账：主链路会调它挂回调，白名单不同步 = 任务直接 failed（本文件既有教训） */
    setSummaryUsageHook(_h?: unknown) {}
  }

  function vecToBytes(v: number[] | null): Buffer | null {
    if (!v) return null;
    return Buffer.from(new Float32Array(v).buffer);
  }

  return { db, blobs, MockLlmClient, MockContextWindow, llmChunksQueue, capturedSystemPrompts, conversations, messages, memories, platforms, models, appConfig, get embedMode() { return embedMode; }, set embedMode(v) { embedMode = v; }, vecToBytes };
});

vi.mock('../src/db.js', () => ({
  dataDir: '/tmp/yz-test-data',
  db: hoisted.db,
  // 2026-10-02：补齐 db.js 导出（手写白名单 mock 必须与生产代码同步，否则报
  //   `No "X" export is defined on the "../src/db.js" mock`，表象却是「任务 failed」）。
  MESSAGE_LIST_COLS:
  'id, conversation_id, user_id, role, content, tool_calls_json, tool_call_id, reasoning_content, tokens, parent_tool_call_id, sub_agent_id, sub_agent_name, sub_agent_depth, created_at',
  deleteMessageSummariesAfter: () => 0,
  clearMessageSummaries: () => {},
  // 2026-10-02：services/context-view.ts（上下文组装唯一出口）新增依赖。
  // ★ 手写白名单 mock 必须同步补，否则 ESM 直接报 "does not provide an export"，
  //   表现为"任务 failed"，看不出真因（本文件此前已记录过同类教训）。
  getLatestMessageSummary: () => null,
  insertMessageSummary: () => "sum_test",
  hasSqliteVec: false,
  getRuntimeWindow: () => null,
  recordTokenSuccess: () => {},
  recordTokenOverflow: () => {},
}));
vi.mock('@yan-zhi/core', () => ({
  // 2026-12-05：artifact-hooks 在模块加载期建 conversation_file 级联触发器，
  //   DDL 常量从 @yan-zhi/core 取 ⇒ 白名单 mock 必须同步补（空串即可：mock 下不建表）。
  CONVERSATION_FILE_DDL: '',
  // repo-map（经 llm-task-manager import）模块加载期 loadTsCompiler() 预热 + parseWithTs 提符号；白名单 mock 必须同步补
  loadTsCompiler: async () => null,
  parseWithTs: () => null,
  LlmClient: hoisted.MockLlmClient,
  getToolRegistry: () => ({ has: () => false, get: () => undefined, names: () => [], execute: async () => { throw new Error('no tool'); } }),
  getApiToolRegistry: () => new Map(),
  ContextWindow: hoisted.MockContextWindow,
  // ★ 手工白名单 mock 的代价：生产代码每加一个被主链路用到的导出，这里就得同步补一个，
  //   否则测试报"任务 failed"（看不出是 mock 缺字段）。2026-09-29 补 adviceForTruncatedArgs。
  // 2026-10-02 补：core 白名单 mock 必须与生产代码同步（具体见本文件 forContextWindow 处注释）。
  // ★ resolveToolPath / visibleMessages 属既有导出，此前未用到故未列；context-view 收敛后
  //   主链路踩到了它们 —— 缺了就是 `工具执行失败: No "resolveToolPath" export`，看不出真因。
  resolveToolPath: (input: unknown, workspaceDir?: string | null) => {
    const raw = typeof input === 'string' ? input.trim() : '';
    const ws = typeof workspaceDir === 'string' ? workspaceDir.trim() : '';
    return raw || ws || '.';
  },
  visibleMessages: (ms: any[]) => (ms || []).filter((m) => !(m && (m.parentToolCallId ?? m.parent_tool_call_id))),
    // ★ 2026-10-03 P0/P1 新增导出（白名单 mock 必须与生产同步，否则任务加载即 failed）：
  //   runCodeDiagnostics / invalidateDiagnosticsCache：编辑后自动诊断钩子（生产代码顶层 import）；
  //   SYNTHETIC_MESSAGE_IDS / isSyntheticMessageId：context-snapshot 从 core 取（白名单缺了
  //   连模块都加载不起来 —— 本文件「手工白名单 mock 的代价」教训的又一次兑现）。
  runCodeDiagnostics: async () => ({ ran: [], projectRoot: null, problems: [], notes: [], durationMs: 0, text: '' }),
  invalidateDiagnosticsCache: () => {},
  SYNTHETIC_MESSAGE_IDS: new Set(['sys', 'summary', '__summary__']),
  isSyntheticMessageId: (id: string) => ['sys', 'summary', '__summary__'].includes(id),
  adviceForTruncatedArgs: () => ({ truncated: false, message: '' }),
  resolveContextWindow: (n: any) => (typeof n === 'number' && n > 0 ? n : 32768),
  // ★ 2026-10-10 补：D4 工具结果常态裁剪（capStaleToolResults）被主链路/context-view 用到，
  //   白名单 mock 未同步 → 任务加载即 failed（报 No "capStaleToolResults" export）。
  //   透传实现：与生产同语义（只裁 content 长度、不动结构、幂等）。
  capStaleToolResults: (ms) => ms,
  // ★ 2026-12-31 补：淘汰档（retireStaleToolResults）被 context-view 常态调用 —— 白名单 mock 同步（同 capStaleToolResults 教训）。
  retireStaleToolResults: (ms) => ms,
  // ★ 2026-10-10 补：A4（读路由按会话隔离）新增 setBrowserToolConversationId 到 core 主链路/白名单，
  //   本手工白名单 mock 未同步 → 浏览器类工具报 No "setBrowserToolConversationId" export。
  setBrowserToolConversationId: () => {},
  // ★ 2026-12 补：tool-juice（juiceMessages）进 context-view 主链路，白名单 mock 未同步 →
  //   任务加载即 failed（报 No "juiceMessages" export）。透传实现：与生产同语义（不改结构）。
  juiceMessages: (ms: any[]) => ({ messages: ms, stats: [] }),
  capStaleReasoning: (ms: any[]) => ms,
}));
vi.mock('../src/mcp/index.js', () => ({ ensureToolsInitialized: () => {} }));
vi.mock('../src/mcp/api-tool-executor.js', () => ({ executeApiTool: vi.fn(), SUPPORTED_API_TOOLS: [] }));
vi.mock('../src/services/ollama-embed.js', () => ({
  embedText: vi.fn(async (text: string) => {
    if (hoisted.embedMode === 'none') return null;
    if (hoisted.embedMode === 'theme') return String(text).includes('深色主题') ? [1, 0, 0] : [0, 1, 0];
    return [0, 1, 0];
  }),
}));

import { createTask, subscribe, getTask } from '../src/llm-task-manager.js';
import { retrieveRelevantMemories, formatMemoryContext, bumpMemoryCache } from '../src/services/memory-service.js';

const USER_ID = 'u_test';
const PLATFORM_ID = 'p_test';
const MODEL_ID = 'agnes-2.5-flash';
const AGENT_ID = 'a_default_assistant';

function waitForTaskDone(taskId: string, timeout = 8000): Promise<{ status: string; error?: string }> {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const check = () => {
      const task = getTask(taskId);
      if (task && task.status !== 'running') return resolve({ status: task.status, error: task.error });
      if (Date.now() - start > timeout) return reject(new Error(`任务超时，状态: ${task?.status || 'N/A'}`));
      setTimeout(check, 30);
    };
    check();
  });
}

/** 种入一条记忆。vec 传 null 则无 embedding（走降级路径） */
function seedMemory(id: string, content: string, type: string, agentId: string | null, vec: number[] | null, createdAt = Date.now() - 3600_000): void {
  hoisted.memories.push({
    id, user_id: USER_ID, agent_id: agentId, content, tags_json: '[]',
    embedding: hoisted.vecToBytes(vec),
    metadata_json: JSON.stringify(type === 'daily' ? { date: '2026-09-06' } : type === 'session' ? { conversationId: 'conv_other' } : {}),
    created_at: createdAt, last_used_at: createdAt, type, use_count: 0,
  });
}

beforeEach(() => {
  hoisted.llmChunksQueue.length = 0;
  hoisted.messages.length = 0;
  hoisted.memories.length = 0;
  hoisted.capturedSystemPrompts.length = 0;
  for (const k of Object.keys(hoisted.appConfig)) delete hoisted.appConfig[k];
  hoisted.embedMode = 'theme';
  bumpMemoryCache(USER_ID); // 每个用例重置 memory-service 的进程内缓存
});

describe('记忆注入（端到端）', () => {
  it('相关查询：记忆被检索并注入 system prompt，快照可见', async () => {
    seedMemory('mem_theme', '用户偏好深色主题，常用 Vue3 + Tauri', 'agent', null, [1, 0, 0]);
    seedMemory('mem_wf', '项目使用 pnpm workspace 管理工作流', 'agent', null, [0, 1, 0]);
    const convId = 'conv_inject_1';
    hoisted.conversations[convId] = { id: convId, user_id: USER_ID, agent_id: AGENT_ID };

    const taskId = createTask({
      conversationId: convId, userId: USER_ID, platformId: PLATFORM_ID, modelId: MODEL_ID,
      userContent: '帮我配置深色主题', agentId: AGENT_ID,
    });
    const unsub = subscribe(taskId, () => {});
    const result = await waitForTaskDone(taskId);
    unsub();
    expect(result.status, result.error).toBe('completed');

    // system prompt 出现「相关记忆」段，且包含相关记忆、不包含无关记忆
    const sys = hoisted.capturedSystemPrompts[0] || '';
    expect(sys).toContain('## 相关记忆');
    expect(sys).toContain('深色主题');
    expect(sys).not.toContain('pnpm workspace');

    // systemPromptSnapshot（前端「查看提示词」）同样可见
    const snapMsg = hoisted.messages.find((m) => m.role === 'assistant' && m.system_prompt_snapshot);
    const snap = JSON.parse(snapMsg.system_prompt_snapshot);
    // ★ 2026-10-12 P2：系统提示词已去重（顶层 systemPrompt 省略；正文超阈值时在 messages[0]
    //   里存 `contentRef` 内容哈希引用）。读侧（服务端 hydrate / 客户端 formatSnapshot）会回填，
    //   这里按同样口径：优先顶层 → messages[0].content → messages[0].contentRef 查 blob。
    const sysMsgs = Array.isArray(snap.messages) ? snap.messages.filter((m: any) => m && m.role === 'system') : [];
    const sysFromSnap = (typeof snap.systemPrompt === 'string' && snap.systemPrompt)
      ? snap.systemPrompt
      : sysMsgs.map((m: any) => m.content || (m.contentRef ? (hoisted.blobs.get(m.contentRef) || '') : '')).join('\n\n');
    expect(sysFromSnap).toContain('## 相关记忆');
    expect(sysFromSnap).toContain('深色主题');

    // 命中反馈闭环：被注入的 use_count +1，未注入的不变
    const hit = hoisted.memories.find((m) => m.id === 'mem_theme');
    const miss = hoisted.memories.find((m) => m.id === 'mem_wf');
    expect(hit.use_count).toBe(1);
    expect(hit.last_used_at).toBeGreaterThan(hit.created_at);
    expect(miss.use_count).toBe(0);
  });

  it('无关查询（端到端 MIN_REL）：余弦过低的记忆不注入 system prompt', async () => {
    // 只种 [1,0,0]（深色主题）记忆；查询不含关键词 → [0,1,0]，余弦 0 < 0.25 → 不注入
    seedMemory('mem_theme', '用户偏好深色主题', 'agent', null, [1, 0, 0]);
    const convId = 'conv_inject_2';
    hoisted.conversations[convId] = { id: convId, user_id: USER_ID, agent_id: AGENT_ID };

    const taskId = createTask({
      conversationId: convId, userId: USER_ID, platformId: PLATFORM_ID, modelId: MODEL_ID,
      userContent: '今天天气怎么样', agentId: AGENT_ID,
    });
    const unsub = subscribe(taskId, () => {});
    const result = await waitForTaskDone(taskId);
    unsub();
    expect(result.status, result.error).toBe('completed');

    const sys = hoisted.capturedSystemPrompts[0] || '';
    expect(sys).not.toContain('## 相关记忆');
    expect(sys).not.toContain('深色主题');
    // 未注入 → use_count 不变
    expect(hoisted.memories[0].use_count).toBe(0);
  });

  it('降级检索：embedding 不可用时按词面命中注入，零命中不注入', async () => {
    hoisted.embedMode = 'none';
    seedMemory('mem_theme', '用户偏好深色主题，常用 Vue3', 'agent', null, null);
    seedMemory('mem_wf', '项目使用 pnpm workspace', 'agent', null, null);

    // 词面命中
    const hit = await retrieveRelevantMemories(USER_ID, null, '深色主题怎么开');
    expect(hit.length).toBe(1);
    expect(hit[0].id).toBe('mem_theme');
    // agent_id 为空的记忆归一化为 profile 维度 → 标签 [画像]
    expect(formatMemoryContext(hit)).toContain('[画像|事实] 用户偏好深色主题');

    // 词面零命中 → 不注入
    const miss = await retrieveRelevantMemories(USER_ID, null, '明天股票行情');
    expect(miss.length).toBe(0);
    expect(formatMemoryContext(miss)).toBe('');
  });

  it('语义去重：余弦 > 0.92 的重复记忆只注入分高者', async () => {
    seedMemory('mem_a', '用户偏好深色主题界面', 'agent', null, [1, 0, 0]);
    seedMemory('mem_b', '用户喜欢深色主题的界面风格', 'agent', null, [1, 0, 0]);
    const items = await retrieveRelevantMemories(USER_ID, null, '深色主题');
    expect(items.length).toBe(1);
  });

  it('MIN_REL 下限：与查询主题无关（余弦 < 0.25）的记忆被过滤', async () => {
    // 查询「深色主题」→ [1,0,0]；记忆 [0,1,0] 余弦 0 → 过滤
    seedMemory('mem_wf', '项目使用 pnpm workspace', 'agent', null, [0, 1, 0]);
    const items = await retrieveRelevantMemories(USER_ID, null, '深色主题');
    expect(items.length).toBe(0);
  });

  it('维度可见性：其他 agent 的记忆不参与检索', async () => {
    seedMemory('mem_other_agent', '深色主题相关的其他智能体记忆', 'agent', 'a_other_agent', [1, 0, 0]);
    seedMemory('mem_mine', '深色主题的当前智能体记忆', 'agent', AGENT_ID, [1, 0, 0]);
    const items = await retrieveRelevantMemories(USER_ID, AGENT_ID, '深色主题');
    expect(items.some((m) => m.id === 'mem_other_agent')).toBe(false);
    expect(items.some((m) => m.id === 'mem_mine')).toBe(true);
  });

  it('注入配置关闭（enabled=false）：相关记忆也不注入', async () => {
    hoisted.appConfig['memory_injection_config'] = JSON.stringify({ enabled: false });
    seedMemory('mem_theme', '用户偏好深色主题', 'agent', null, [1, 0, 0]);
    const convId = 'conv_inject_3';
    hoisted.conversations[convId] = { id: convId, user_id: USER_ID, agent_id: AGENT_ID };

    const taskId = createTask({
      conversationId: convId, userId: USER_ID, platformId: PLATFORM_ID, modelId: MODEL_ID,
      userContent: '帮我配置深色主题', agentId: AGENT_ID,
    });
    const unsub = subscribe(taskId, () => {});
    const result = await waitForTaskDone(taskId);
    unsub();
    expect(result.status, result.error).toBe('completed');

    const sys = hoisted.capturedSystemPrompts[0] || '';
    expect(sys).not.toContain('## 相关记忆');
  });
});
