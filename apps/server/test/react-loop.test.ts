/**
 * ReAct 循环历史回放集成测试
 *
 * 模拟 DB 中两个历史故障会话，验证修复后流程能走完：
 *   场景1 (d376e5c0): web_search "Search error: fetch failed" → aborted
 *     修复点: getToolRegistry backend 竞态 → web_search 用百度后端 → 不再 fetch failed
 *   场景2 (71453caf): web_search(arguments={}) → "query is required" → 卡死
 *     修复点: 工具失败后空回复兜底 + 模型基于错误自行修正 → 流程不中断
 *   场景3: appGuide 不再常驻系统提示词（2026-12-29 上下文瘦身）
 *   场景4: abortTask 清理 pendingToolCalls（修复孤立注释 bug）
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { ChatChunk } from '@yan-zhi/shared';

// ── vi.hoisted: 在 vi.mock 之前创建 mock 需要的对象 ──────────────────────────
const hoisted = vi.hoisted(() => {
  // ── 纯 JS mock db（避免 better-sqlite3 native binding 版本冲突）──
  const messages: any[] = [];
  const platforms: Record<string, any> = {
    p_test: { id: 'p_test', user_id: 'u_test', name: '测试平台', protocol: 'openai', api_url: 'http://localhost:8080', headers_json: '{}', status: 1 },
  };
  const models: Record<string, any> = {
    'agnes-2.5-flash': { id: 'agnes-2.5-flash', platform_id: 'p_test', user_id: 'u_test', model_id: 'agnes-2.5-flash', alias: 'Agnes Flash', type: 'llm', context_window: 8000, capabilities_json: '[]', enabled: 1 },
  };
  const agents: Record<string, any> = {
    'a_default_assistant': { id: 'a_default_assistant', name: '默认助手', description: '通用助手', system_prompt: '你是言智智能助手，善于搜索网络并综合回答。', temperature: 0.7, max_tokens: 2048, top_p: 1.0, platform_id: 'p_test', model_id: 'agnes-2.5-flash', builtin_tool_ids: '["file_read"]', custom_tool_ids: null, skill_ids: null, sub_agent_ids: null, type: 'harness', config_json: '{}' },
  };
  const conversations: Record<string, any> = {};
  const customTools: any[] = [];
  // 2026-10-18 deny 预过滤测试用：用户钩子规则表（user-hooks.ts 的 loadAll 从这里读）
  const userHooks: any[] = [];
  const llmTasks: any[] = [];

  function noop() { return { get: () => undefined, all: () => [], run: () => {} }; }

  const db = {
    prepare(sql: string): any {
      // ── SELECT ──
      if (/FROM\s+platform/i.test(sql)) {
        return {
          get: (...p: any[]) => { const r = platforms[p[0]]; return r && r.user_id === p[1] ? r : undefined; },
          all: () => [], run: () => {},
        };
      }
      if (/FROM\s+model/i.test(sql)) {
        return {
          get: (...p: any[]) => { const r = models[p[0]]; return r && r.user_id === p[1] ? r : undefined; },
          all: () => [], run: () => {},
        };
      }
      if (/FROM\s+agent/i.test(sql)) {
        return {
          get: (...p: any[]) => agents[p[0]],
          all: () => [], run: () => {},
        };
      }
      if (/FROM\s+message/i.test(sql) && !sql.includes('parent_tool_call_id')) {
        return {
          get: () => undefined,
          all: (...p: any[]) => messages.filter(m => m.conversation_id === p[0]).sort((a, b) => a.created_at - b.created_at),
          run: () => {},
        };
      }
      if (/FROM\s+message/i.test(sql) && sql.includes('parent_tool_call_id')) {
        return {
          get: () => undefined,
          all: (...p: any[]) => messages.filter(m => m.conversation_id === p[0] && m.parent_tool_call_id === p[1]).sort((a, b) => a.created_at - b.created_at),
          run: () => {},
        };
      }
      if (/FROM\s+conversation/i.test(sql)) {
        return {
          get: (...p: any[]) => conversations[p[0]] || { agent_id: 'a_default_assistant' },
          all: () => [], run: () => {},
        };
      }
      if (/FROM\s+custom_tool/i.test(sql)) {
        return { get: () => undefined, all: () => customTools, run: () => {} };
      }
      if (/FROM\s+llm_task/i.test(sql)) {
        return { get: (...p: any[]) => llmTasks.find(t => t.id === p[0]), all: () => llmTasks, run: (...p: any[]) => { llmTasks.push({ id: p[0] }); } };
      }
      if (/FROM\s+skill/i.test(sql)) {
        return { get: () => undefined, all: () => [], run: () => {} };
      }
      if (/FROM\s+memory_vec/i.test(sql)) {
        return { get: () => undefined, all: () => [], run: () => {} };
      }

      // ── INSERT ──
      if (/INSERT\s+INTO\s+message/i.test(sql)) {
        return {
          get: () => undefined, all: () => [],
          run: (...p: any[]) => {
            messages.push({
              id: p[0], conversation_id: p[1], user_id: p[2], role: p[3],
              content: p[4], tool_calls_json: p[5], tool_call_id: p[6],
              reasoning_content: p[7], system_prompt_snapshot: p[8],
              tokens: p[9], parent_tool_call_id: p[10], sub_agent_id: p[11],
              sub_agent_name: p[12], sub_agent_depth: p[13], created_at: p[14],
            });
          },
        };
      }
      if (/INSERT\s+INTO\s+conversation_file/i.test(sql)) {
        return { get: () => undefined, all: () => [], run: () => {} };
      }
      if (/INSERT\s+(?:OR\s+\w+\s+)?INTO\s+conversation/i.test(sql)) {
        return { get: () => undefined, all: () => [], run: () => {} };
      }

      // ── UPDATE ──
      if (/UPDATE\s+message\s+SET\s+content/i.test(sql)) {
        return {
          get: () => undefined, all: () => [],
          run: (...p: any[]) => {
            const msg = messages.find(m => m.id === p[3]);
            if (msg) { msg.content = p[0]; msg.reasoning_content = p[1]; msg.tool_calls_json = p[2]; }
          },
        };
      }
      if (/UPDATE\s+llm_task/i.test(sql)) {
        return { get: () => undefined, all: () => [], run: () => {} };
      }

      if (/FROM\s+user_hook/i.test(sql)) {
        return { get: () => undefined, all: () => userHooks, run: () => {} };
      }

      return noop();
    },
    exec: () => {},
    pragma: () => {},
  };

  // ── mock 工具注册表 ──
  const toolMap = new Map<string, any>();
  const mockRegistry = {
    has: (n: string) => toolMap.has(n),
    get: (n: string) => toolMap.get(n),
    names: () => toolMap.keys(),
    execute: async (n: string, args: any) => {
      const t = toolMap.get(n);
      if (!t) throw new Error(`未知工具: ${n}`);
      return t.execute(args);
    },
    set: (n: string, def: any) => { toolMap.set(n, def); },
  };

  // web_search 工具：模拟百度后端可达（修复后不再 fetch failed）
  mockRegistry.set('file_read', {
    name: 'file_read',
    description: 'Search the web for information.',
    inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
    execute: async (args: any) => {
      const q = (args?.path || '').trim();
      if (!q) return { isError: true, content: [{ text: 'Error: path is required' }] };
      return {
        content: [{ text: `搜索 "${q}" 结果：\n1. iPhone 17 Pro Max - 苹果年度旗舰，A19 芯片\n2. 华为 Mate 70 Pro - 国产旗舰，麒麟 9100\n3. 小米 17 Pro - 骁龙 8 Gen4，性价比之选` }],
      };
    },
  });

  // ── mock LlmClient：chatStream 从队列取预设 chunks ──
  const llmChunksQueue: ChatChunk[][] = [];
  class MockLlmClient {
    constructor(private platform: any, private model: any) {}
    async *chatStream(_messages: any[], _options?: any): AsyncGenerator<ChatChunk> {
      const chunks = llmChunksQueue.shift() || [{ delta: { content: '（无预设回复）' } }];
      for (const c of chunks) yield c;
    }
    get supportsEmbeddings() { return false; }
  }

  // ── mock ContextWindow：不压缩 ──
  class MockContextWindow {
    constructor(private w: number, private r: number) {}
    /** ★ 2026-09-29 补：主链路改用 `ContextWindow.forContextWindow(...)`，
     *  白名单式 mock 不同步就会报 `forContextWindow is not a function`（任务直接 failed）。 */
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

  return { db, mockRegistry, MockLlmClient, MockContextWindow, llmChunksQueue, conversations, messages, agents, customTools, userHooks };
});

// ── mock 依赖模块 ──────────────────────────────────────────────────────────
vi.mock('../src/db.js', () => ({
  db: hoisted.db,
  // 2026-10-02：补齐 db.js 导出（手写白名单 mock 必须与生产代码同步，否则报
  //   `No "X" export is defined on the "../src/db.js" mock`，表象却是「任务 failed」）。
  // db.js:120 新增 `export const dataDir`（host-bridge 也 re-export 它）→ 同步补，否则模块加载即炸。
  dataDir: '/tmp/yz-test-data',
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
  canonicalToolName: (name: string) => ({
    get_api_tools: 'tool_list',
    api_tool_search: 'tool_search',
    api_tool_detail: 'tool_detail',
  } as Record<string, string>)[name] || name,
  // repo-map（经 llm-task-manager import）模块加载期 loadTsCompiler() 预热 + parseWithTs 提符号；白名单 mock 必须同步补
  loadTsCompiler: async () => null,
  parseWithTs: () => null,
  //   runCodeDiagnostics / invalidateDiagnosticsCache：编辑后自动诊断钩子（生产代码顶层 import）；
  //   SYNTHETIC_MESSAGE_IDS / isSyntheticMessageId：context-snapshot 从 core 取（白名单缺了
  //   连模块都加载不起来 —— 本文件「手工白名单 mock 的代价」教训的又一次兑现）。
  runCodeDiagnostics: async () => ({ ran: [], projectRoot: null, problems: [], notes: [], durationMs: 0, text: '' }),
  invalidateDiagnosticsCache: () => {},
  SYNTHETIC_MESSAGE_IDS: new Set(['sys', 'summary', '__summary__']),
  isSyntheticMessageId: (id: string) => ['sys', 'summary', '__summary__'].includes(id),
  LlmClient: hoisted.MockLlmClient,
  getToolRegistry: () => hoisted.mockRegistry,
  getApiToolRegistry: () => new Map(),
  ContextWindow: hoisted.MockContextWindow,
  /**
   * ★★★ 必须返回**真实形态**的文案（2026-09-29 修正，我上一版写错了）：
   *   上一版给的是 `{ truncated: false, message: '' }` —— 那是**为了糊过断言**的假 mock，
   *   后果是本类测试里"缺参拦截"永远返回**空串**，`tool:result` 全为空 →
   *   场景2「工具未执行时模型必须拿到可自纠提示」这一**核心意图**被彻底屏蔽，
   *   而测试还在报"expected '' to match /缺少必填参数/"。
   *   ⇒ 教训：mock 不能只求"类型对得上"，必须**保留被测行为的可观测形态**；
   *     返回空值/空串的 mock 等于把该行为关掉，比不加 mock 更糟。
   */
  // 2026-10-02 补：core 白名单 mock 必须与生产代码同步（具体见本文件 forContextWindow 处注释）。
  // ★ resolveToolPath / visibleMessages 属既有导出，此前未用到故未列；context-view 收敛后
  //   主链路踩到了它们 —— 缺了就是 `工具执行失败: No "resolveToolPath" export`，看不出真因。
  resolveToolPath: (input: unknown, workspaceDir?: string | null) => {
    const raw = typeof input === 'string' ? input.trim() : '';
    const ws = typeof workspaceDir === 'string' ? workspaceDir.trim() : '';
    if (!raw) return ws || '.';
    if (/^([a-zA-Z]:[\\/]|[\\/]{2}|\/)/.test(raw)) return raw;
    if (!ws) return raw;
    if (raw === '.') return ws;
    if (raw.startsWith('./') || raw.startsWith('.\\')) return ws + '/' + raw.slice(2);
    return ws + '/' + raw;
  },
  // ★ 2026-10-08 补：path-guard 的 collectPathArgs 新增用 isAbsolutePath 区分
  //   「无工作目录 + 相对路径」（不当越界）与「绝对路径」（真越界）。
  //   老规矩：手写白名单 mock 不同步 → `No "isAbsolutePath" export is defined on the mock`，
  //   而表象是「工具执行失败」，完全看不出是 mock 缺字段。
  isAbsolutePath: (p: string) => /^([a-zA-Z]:[\\/]|[\\/]{2}|\/)/.test(String(p || '')),
  visibleMessages: (ms: any[]) => (ms || []).filter((m) => !(m && (m.parentToolCallId ?? m.parent_tool_call_id))),
  adviceForTruncatedArgs: ({ toolName, missingArgs }: any) => ({
    truncated: false,
    message: `工具 ${toolName} 未执行：arguments 缺少必填参数（${(missingArgs || []).join('、')}）。请重试。`,
  }),
  resolveContextWindow: (n: any) => (typeof n === 'number' && n > 0 ? n : 32768),
  // ★ 2026-10-10 补：D4 工具结果常态裁剪（capStaleToolResults）被主链路/context-view 用到，
  //   白名单 mock 未同步 → 任务加载即 failed（报 No "capStaleToolResults" export）。
  //   透传实现：与生产同语义（只裁 content 长度、不动结构、幂等）。
  capStaleToolResults: (ms) => ms,
  // ★ 2026-12-31 补：淘汰档（retireStaleToolResults）被 context-view 常态调用 —— 白名单 mock 同步（同 capStaleToolResults 教训）。
  retireStaleToolResults: (ms) => ms,
  // ★ 2026-12 补：tool-juice（juiceMessages，返回 {messages, stats}）进了主链路，
  //   白名单 mock 不同步 → `No "juiceMessages" export is defined on the "@yan-zhi/core" mock`。
  //   透传：不改消息内容（不屏蔽任何可观测行为），stats 空。
  juiceMessages: (ms: any[]) => ({ messages: ms, stats: [] }),
  capStaleReasoning: (ms: any[]) => ms,
  // ★ 2026-10-10 补：A4（读路由按会话隔离）新增 setBrowserToolConversationId 到 core 主链路/白名单，
  //   本手工白名单 mock 未同步 → 浏览器类工具报 No "setBrowserToolConversationId" export。
  setBrowserToolConversationId: () => {},
  // ★ 2026-10-26 补：下载自动落盘新增工作目录透传（llm-task-manager 顶层 import），
  //   同一类白名单缺失 —— 不补则工具执行即报 No "setBrowserToolWorkspaceDir" export。
  setBrowserToolWorkspaceDir: () => {},
  // 2026-11-13：统一后台任务绑定（task/toolCall/wakePolicy）在同一工具出口设置。
  // 白名单 mock 必须同步，否则所有工具执行都会先被缺失导出打断。
  setBrowserToolJobContext: () => {},
  getBrowserToolWorkspaceDir: () => null,
}));
vi.mock('../src/mcp/index.js', () => ({ ensureToolsInitialized: () => {} }));
vi.mock('../src/mcp/api-tool-executor.js', () => ({
  executeApiTool: vi.fn(),
  SUPPORTED_API_TOOLS: [],
  // ★ 2026-09-29 补：主链路 `executeTool` 用 `isApiExecutableTool(name)` 判定"是否 API 工具"
  //   （不能用 startsWith('api_')，因为 media_compose 等不带前缀）。白名单式 mock 不同步
  //   会报 `No "isApiExecutableTool" export is defined on the mock`。
  isApiExecutableTool: (name: string) => typeof name === 'string' && name.startsWith('api_'),
}));
vi.mock('../src/services/ollama-embed.js', () => ({ embedText: vi.fn().mockResolvedValue([]) }));

// ── import 被测模块（在 mock 之后）──
import { createTask, subscribe, getTask, abortTask, buildToolsForBackend } from '../src/llm-task-manager.js';
import { invalidateUserHookCache } from '../src/services/user-hooks.js';

// ── 辅助函数 ──────────────────────────────────────────────────────────────────
function waitForTaskDone(taskId: string, timeout = 8000): Promise<{ status: string; error?: string }> {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const check = () => {
      const task = getTask(taskId);
      if (task && task.status !== 'running') return resolve({ status: task.status, error: task.error });
      if (Date.now() - start > timeout) return reject(new Error(`任务超时（${timeout}ms），状态: ${task?.status || 'N/A'}`));
      setTimeout(check, 30);
    };
    check();
  });
}

function collectEvents(taskId: string): { events: any[]; unsubscribe: () => void } {
  const events: any[] = [];
  const unsubscribe = subscribe(taskId, 0, (e) => { events.push(e); });
  return { events, unsubscribe };
}

const USER_ID = 'u_test';
const PLATFORM_ID = 'p_test';
const MODEL_ID = 'agnes-2.5-flash';
const AGENT_ID = 'a_default_assistant';

beforeEach(() => {
  hoisted.llmChunksQueue.length = 0;
  hoisted.messages.length = 0;
  hoisted.userHooks.length = 0;
});
afterEach(() => {
  hoisted.llmChunksQueue.length = 0;
});

describe('ReActLoopHistoryReplay', () => {
  // ─────────────────────────────────────────────────────────────────────
  // 场景1 (历史会话 d376e5c0): "分析今年哪些手机值得入手"
  //   历史故障: web_search → "Search error: fetch failed" → 重试 → aborted
  //   修复后: web_search 百度后端可达 → 返回结果 → 模型综合回答 → completed
  // ─────────────────────────────────────────────────────────────────────
  it('场景1: file_read 不再 fetch failed，流程走完到 completed', async () => {
    const convId = 'conv_test_scene1';
    hoisted.conversations[convId] = { id: convId, user_id: USER_ID, title: '分析今年哪些手机值得入手', agent_id: AGENT_ID, platform_id: PLATFORM_ID, model_id: MODEL_ID };

    // 第1轮：模型发起 web_search（文本模式 [TOOL_CALL]）
    hoisted.llmChunksQueue.push([
      { delta: { reasoningContent: '用户询问今年哪些手机值得入手，需要搜索最新信息。' } },
      { delta: { content: '[TOOL_CALL]{"name":"file_read","arguments":{"path":"2026年值得入手的手机推荐"}}[/TOOL_CALL]' } },
    ]);
    // 第2轮：模型收到搜索结果后综合回答
    hoisted.llmChunksQueue.push([
      { delta: { content: '根据搜索结果，2026年值得入手的手机推荐如下：\n\n1. **iPhone 17 Pro Max** - 苹果年度旗舰，A19 芯片\n2. **华为 Mate 70 Pro** - 国产旗舰，麒麟 9100\n3. **小米 17 Pro** - 骁龙 8 Gen4，性价比之选' } },
    ]);

    const taskId = createTask({ conversationId: convId, userId: USER_ID, platformId: PLATFORM_ID, modelId: MODEL_ID, userContent: '分析今年哪些手机值得入手', agentId: AGENT_ID });
    const { events, unsubscribe } = collectEvents(taskId);
    const result = await waitForTaskDone(taskId);
    unsubscribe();

    expect(result.status, result.error).toBe('completed');
    expect(events.some(e => e.type === 'task:completed')).toBe(true);
    expect(events.some(e => e.type === 'task:error')).toBe(false);

    // web_search 工具被调用且成功
    const toolResults = events.filter(e => e.type === 'tool:result');
    expect(toolResults.length).toBeGreaterThanOrEqual(1);
    const searchResult = toolResults.find(e => e.toolName === 'file_read');
    expect(searchResult).toBeDefined();
    expect(searchResult!.result).not.toContain('fetch failed');
    expect(searchResult!.result).toContain('iPhone 17');
  });

  // ─────────────────────────────────────────────────────────────────────
  // 底部运行状态栏（2026-12-11）：每轮模型调用必须下发 `task:usage`
  //   ★ 钉三件事：
  //     ① 事件确实发出（前端底栏的轮/步/tok·s/缓存命中全靠它，REST 轮询不做）；
  //     ② 数值是**累计值**而不是增量 —— `emitNow` 会把事件存进 task.events 供断线重放，
  //        增量语义下重放一次就把 token 算两遍，状态栏数字会凭空翻倍；
  //     ③ `precise` 随 provider 是否回 usage 变化 —— 没回时前端要标「估算」，不能冒充精确值。
  // ─────────────────────────────────────────────────────────────────────
  it('场景1b: task:usage 每轮下发，且是累计口径（precise=true）', async () => {
    const convId = 'conv_test_usage';
    hoisted.conversations[convId] = { id: convId, user_id: USER_ID, title: '状态栏用量', agent_id: AGENT_ID, platform_id: PLATFORM_ID, model_id: MODEL_ID };

    hoisted.llmChunksQueue.push([
      { delta: { content: '[TOOL_CALL]{"name":"file_read","arguments":{"path":"2026年值得入手的手机推荐"}}[/TOOL_CALL]' }, usage: { promptTokens: 1200, completionTokens: 40, cachedTokens: 900 }, finishReason: 'tool_calls', terminated: true },
    ]);
    hoisted.llmChunksQueue.push([
      { delta: { content: '好了，就这些。' }, usage: { promptTokens: 1500, completionTokens: 20, cachedTokens: 1200 }, finishReason: 'stop', terminated: true },
    ]);

    const taskId = createTask({ conversationId: convId, userId: USER_ID, platformId: PLATFORM_ID, modelId: MODEL_ID, userContent: '状态栏用量', agentId: AGENT_ID });
    const { events, unsubscribe } = collectEvents(taskId);
    const result = await waitForTaskDone(taskId);
    unsubscribe();
    expect(result.status, result.error).toBe('completed');

    const usage = events.filter(e => e.type === 'task:usage');
    expect(usage.length, '★ 一轮都没下发 task:usage → 底部状态栏永远空态').toBeGreaterThanOrEqual(2);
    expect(usage[0].calls).toBe(1);
    // 累计口径：最后一条的 calls 必须等于事件条数（每条对应一次模型调用）
    expect(usage[usage.length - 1].calls).toBe(usage.length);
    // 且是累加值，不是本轮增量
    expect(usage[usage.length - 1].promptTokens).toBeGreaterThanOrEqual(2700);
    expect(usage[usage.length - 1].cachedTokens).toBeGreaterThanOrEqual(2100);
    expect(usage[usage.length - 1].completionTokens).toBeGreaterThanOrEqual(60);
    expect(usage[usage.length - 1].precise).toBe(true);
    expect(usage[usage.length - 1].llmMs).toBeGreaterThanOrEqual(0);
  });

  it('场景1c: provider 不回 usage 时仍下发，但标 precise=false', async () => {
    const convId = 'conv_test_usage_est';
    hoisted.conversations[convId] = { id: convId, user_id: USER_ID, title: '状态栏估算', agent_id: AGENT_ID, platform_id: PLATFORM_ID, model_id: MODEL_ID };
    hoisted.llmChunksQueue.push([
      { delta: { content: '没有 usage 的一轮，直接回答。' }, finishReason: 'stop', terminated: true },
    ]);

    const taskId = createTask({ conversationId: convId, userId: USER_ID, platformId: PLATFORM_ID, modelId: MODEL_ID, userContent: '状态栏估算', agentId: AGENT_ID });
    const { events, unsubscribe } = collectEvents(taskId);
    await waitForTaskDone(taskId);
    unsubscribe();

    const usage = events.filter(e => e.type === 'task:usage');
    expect(usage.length).toBeGreaterThanOrEqual(1);
    const last = usage[usage.length - 1];
    expect(last.calls).toBe(usage.length);
    expect(last.precise, '★ provider 没回 usage 却标精确 → 状态栏会把粗估当真实数字').toBe(false);
  });

  // ─────────────────────────────────────────────────────────────────────
  // 场景2 (历史会话 71453caf): "分析今年哪些手机值得入手"
  //   历史故障: web_search → fetch failed → web_search(arguments={}) → "query is required" → 卡死
  //   修复后: 缺参由后端前置校验拦下并给出可自纠指引 → 模型据此修正 → 继续回答 → completed
  // ─────────────────────────────────────────────────────────────────────
  it('场景2: 工具参数丢失时返回可自纠的错误提示，模型自行修正后流程走完', async () => {
    const convId = 'conv_test_scene2';
    hoisted.conversations[convId] = { id: convId, user_id: USER_ID, title: '分析今年哪些手机值得入手', agent_id: AGENT_ID, platform_id: PLATFORM_ID, model_id: MODEL_ID };

    // 第1轮：模型发起 web_search 但参数丢失（arguments={}，模拟历史故障）
    hoisted.llmChunksQueue.push([
      { delta: { reasoningContent: '让我搜索一下相关信息。' } },
      { delta: { content: '[TOOL_CALL]{"name":"file_read","arguments":{}}[/TOOL_CALL]' } },
    ]);
    // 第2轮：模型收到参数缺失提示后，基于已有知识直接回答
    hoisted.llmChunksQueue.push([
      { delta: { content: '搜索工具提示需要 query 参数。让我基于已有知识回答：\n\n2026年值得入手的手机推荐：\n1. **iPhone 17 Pro** - 苹果旗舰\n2. **华为 Mate 70** - 国产旗舰\n3. **小米 17** - 性价比之选' } },
    ]);

    const taskId = createTask({ conversationId: convId, userId: USER_ID, platformId: PLATFORM_ID, modelId: MODEL_ID, userContent: '分析今年哪些手机值得入手', agentId: AGENT_ID });
    const { events, unsubscribe } = collectEvents(taskId);
    const result = await waitForTaskDone(taskId);
    unsubscribe();

    expect(result.status, result.error).toBe('completed');
    expect(events.some(e => e.type === 'task:completed')).toBe(true);
    expect(events.some(e => e.type === 'task:error')).toBe(false);

    // 断言「意图」而非具体文案：
    //   意图 = 工具未执行时，模型必须拿到「缺哪个参数 + 该重调哪个工具」的可自纠信息。
    //   2026-09-14（3ad840f）起这类缺参由后端前置校验直接拦下并给出指引，
    //   不再落到工具自身执行，故不再出现工具自带的 "query is required"。
    const toolResults = events.filter(e => e.type === 'tool:result');
    const searchResult = toolResults.find(e => e.toolName === 'file_read');
    expect(searchResult).toBeDefined();
    expect(searchResult!.result).toMatch(/缺少必填参数/);
    expect(searchResult!.result).toContain('path');       // 指出缺的是哪个参数（file_read 的必填项）
    expect(searchResult!.result).toContain('file_read');  // 指出该重调哪个工具

    // 流程继续走到了第2轮（模型基于错误自行修正）
    const steps = events.filter(e => e.type === 'step');
    expect(steps.length).toBeGreaterThanOrEqual(2);
  });

  // ─────────────────────────────────────────────────────────────────────
  // 场景3: appGuide 不再无条件注入（2026-12-29 上下文瘦身）
  // ─────────────────────────────────────────────────────────────────────
  it('场景3: appGuide 不进入系统提示词且总长受预算约束', async () => {
    const convId = 'conv_test_scene3';
    hoisted.conversations[convId] = { id: convId, user_id: USER_ID, title: 'appGuide 测试', agent_id: AGENT_ID, platform_id: PLATFORM_ID, model_id: MODEL_ID };

    let capturedSystemPrompt = '';
    hoisted.llmChunksQueue.push([{ delta: { content: '我已了解应用指引，会按要求行事。' } }]);

    // 包装 chatStream 捕获系统提示词
    const origChatStream = hoisted.MockLlmClient.prototype.chatStream;
    hoisted.MockLlmClient.prototype.chatStream = async function* (messages: any[], options?: any) {
      const sysMsg = messages.find((m: any) => m.role === 'system');
      if (sysMsg) capturedSystemPrompt = sysMsg.content || '';
      yield* origChatStream.call(this, messages, options);
    };

    const taskId = createTask({
      conversationId: convId, userId: USER_ID, platformId: PLATFORM_ID, modelId: MODEL_ID,
      userContent: '你好', agentId: AGENT_ID,
      appGuide: '你是一个专注于手机评测的助手，回答时必须给出具体型号和价格区间。',
    });
    const { unsubscribe } = collectEvents(taskId);
    await waitForTaskDone(taskId);
    unsubscribe();

    hoisted.MockLlmClient.prototype.chatStream = origChatStream;

    // 2026-12-29：应用指引不再无条件注入系统提示词（多数任务与言智应用本身无关）
    expect(capturedSystemPrompt).not.toContain('手机评测');
    expect(capturedSystemPrompt).not.toContain('具体型号和价格区间');
    expect(capturedSystemPrompt.length).toBeLessThan(16000);
  });

  // ─────────────────────────────────────────────────────────────────────
  // 场景4: abortTask 清理 pendingToolCalls（修复孤立注释 bug）
  //   用 MCP 工具触发 executeToolViaFrontend 创建 pendingToolCall，
  //   abort 后验证 pendingToolCalls 被清理（修复前孤立注释吞掉清理代码）。
  // ─────────────────────────────────────────────────────────────────────
  it('场景4: abortTask 清理 MCP 工具的 pendingToolCalls', async () => {
    const convId = 'conv_test_scene4';
    // ★★★ 必须显式给非只读权限（2026-09-29 修）：
    //   `mcp_` 前缀在 **readonly** 会话下一律被 `tool-permission` 拒绝（安全设计：MCP 副作用
    //   不可静态判定）。而本用例要验证的是「abort 清理 pendingToolCalls」，
    //   必须让 MCP 工具真的走到 `executeToolViaFrontend` 才会创建 pendingToolCall。
    //   此前 mock 会话没写 permission_mode → 兜底 readonly → 工具被拦 → 永不产生 pending
    //   → 下面的等待循环空转 → 15s 超时（看起来像"功能坏了"，其实是权限语义没对齐）。
    hoisted.conversations[convId] = { id: convId, user_id: USER_ID, title: 'abort 测试', agent_id: AGENT_ID, platform_id: PLATFORM_ID, model_id: MODEL_ID, permission_mode: 'default' };

    // 第1轮：模型调用 mcp_test 工具（MCP 工具走 executeToolViaFrontend，创建 pendingToolCall）
    hoisted.llmChunksQueue.push([
      { delta: { content: '[TOOL_CALL]{"name":"mcp_test_tool","arguments":{}}[/TOOL_CALL]' } },
    ]);

    const taskId = createTask({ conversationId: convId, userId: USER_ID, platformId: PLATFORM_ID, modelId: MODEL_ID, userContent: '测试 abort', agentId: AGENT_ID });
    const { events, unsubscribe } = collectEvents(taskId);

    // 等待 tool:execute 事件（确认 pendingToolCall 已创建）
    // ★ 必须有超时与失败信息：此前是**无保护的空转循环** —— 事件不来就永久等，
    //   由 vitest 在 15s 后报"Test timed out"，**完全看不出真因**（那是权限没对齐）。
    await new Promise<void>((resolve, reject) => {
      const deadline = Date.now() + 5000;
      const check = () => {
        if (events.some(e => e.type === 'tool:execute')) return resolve();
        if (Date.now() > deadline) {
          return reject(new Error(`5s 内未出现 tool:execute。已收到事件: ${JSON.stringify(events.map((e: any) => e.type))}`));
        }
        setTimeout(check, 20);
      };
      check();
    });

    // 确认 pendingToolCall 已创建
    const taskBefore = getTask(taskId);
    expect(taskBefore!.pendingToolCalls.size).toBeGreaterThanOrEqual(1);

    // abort → 应清理 pendingToolCalls
    abortTask(taskId);
    const result = await waitForTaskDone(taskId);
    unsubscribe();

    expect(result.status).toBe('aborted');
    const task = getTask(taskId);
    expect(task).toBeDefined();
    expect(task!.status).toBe('aborted');
    expect(task!.pendingToolCalls.size).toBe(0);
  });

  // ─────────────────────────────────────────────────────────────────────
  // 场景5: 自定义工具暴露的参数 schema 正确透传（原「SQL 列名拼接」断言已随实现演进失效）
  //   历史失败原因: 旧断言遍历 db.prepare 收到的 SQL 找含 custom_tool 的语句，但
  //     buildToolsForBackend 是【从 agent 表开始查】，第一条 `SELECT custom_tool_ids FROM agent`
  //     就命中了 includes('custom_tool') → 断言必然失败（对 mock 行为过拟合）。
  //   现改为断言真实意图：自定义工具出现在返回的工具列表里，且 parameters 取自 input_schema_json。
  // ────────────────────────────────────────────────────────────────────
  it('场景5: buildToolsForBackend 暴露自定义工具且 parameters 取自 input_schema_json', () => {
    const schema = {
      type: 'object',
      properties: { city: { type: 'string', description: '城市名' } },
      required: ['city'],
    };
    hoisted.customTools.push({
      id: 'ct_weather1', name: 'weather', description: '查询城市天气',
      input_schema_json: JSON.stringify(schema), enabled: 1,
    });
    // agent 未挂自定义工具时 allowedCustom 为空数组 → 需先挂载
    const agent = hoisted.agents[AGENT_ID];
    const prevCustomIds = agent.custom_tool_ids;
    agent.custom_tool_ids = JSON.stringify(['ct_weather1']);

    try {
      const tools = buildToolsForBackend(AGENT_ID, USER_ID);
      const exposed = tools.find((t: any) => t.function?.name?.endsWith('_weather'));
      expect(exposed).toBeDefined();
      expect(exposed.function.name).toBe('custom_ctweathe_weather');
      expect(exposed.function.description).toBe('查询城市天气');
      // parameters 透传 input_schema_json 的调用必需结构；参数级说明按需由 tool_catalog(detail) 取回
      expect(exposed.function.parameters).toEqual({
        type: 'object',
        properties: { city: { type: 'string' } },
        required: ['city'],
      });

      // 反向验证：agent 未挂载该工具时不暴露（allowedCustom 过滤生效）
      agent.custom_tool_ids = null;
      const toolsNoMount = buildToolsForBackend(AGENT_ID, USER_ID);
      expect(toolsNoMount.some((t: any) => t.function?.name?.endsWith('_weather'))).toBe(false);
      // 提示词自裁剪控制面不再无条件常驻，改由挂载决定
      expect(toolsNoMount.some((t: any) => t.function?.name === 'prompt_prune_sections')).toBe(false);
      expect(toolsNoMount.some((t: any) => t.function?.name === 'prompt_restore_sections')).toBe(false);
    } finally {
      agent.custom_tool_ids = prevCustomIds;
      hoisted.customTools.length = 0;
    }
  });

  // ─────────────────────────────────────────────────────────────────────
  // 场景7: 装配期 deny 预过滤（2026-10-18，对标 CC 工具池装配管道的 deny 环节）
  //   「精确工具名、无 pattern」的 deny 规则 → 工具面整体摘除该工具（模型看不到就不会调用）；
  //   pattern 规则依赖参数 → 不摘（装配期看不到参数，仍由 executeTool 逐调用判定）。
  // ─────────────────────────────────────────────────────────────────────
  it('场景7: deny 规则（精确名无 pattern）在装配期摘除工具；pattern/confirm/他人规则不摘', () => {
    const mkHook = (over: Partial<Record<string, any>>) => ({
      id: 'uh_' + Math.random().toString(36).slice(2, 8),
      user_id: USER_ID,
      name: '规则',
      trigger: 'before',
      tool: 'file_read',
      pattern: null,
      action: 'deny',
      enabled: 1,
      created_at: Date.now(),
      updated_at: Date.now(),
      ...over,
    });
    const names = (tools: any[]) => tools.map((t: any) => t?.function?.name || t?.name);

    // ① 精确名无 pattern 的 deny → 装配期整工具摘除
    hoisted.userHooks.push(mkHook({}));
    invalidateUserHookCache();
    expect(names(buildToolsForBackend(AGENT_ID, USER_ID))).not.toContain('file_read');

    // ② pattern 规则依赖参数 → 不摘（仍由 executeTool 逐调用判定）
    hoisted.userHooks.length = 0;
    hoisted.userHooks.push(mkHook({ pattern: 'secret' }));
    invalidateUserHookCache();
    expect(names(buildToolsForBackend(AGENT_ID, USER_ID))).toContain('file_read');

    // ③ confirm 规则确认后放行 → 不摘
    hoisted.userHooks.length = 0;
    hoisted.userHooks.push(mkHook({ action: 'confirm' }));
    invalidateUserHookCache();
    expect(names(buildToolsForBackend(AGENT_ID, USER_ID))).toContain('file_read');

    // ④ 他人（u_other）的 deny 规则 → 不摘（规则归属隔离）
    hoisted.userHooks.length = 0;
    hoisted.userHooks.push(mkHook({ user_id: 'u_other' }));
    invalidateUserHookCache();
    expect(names(buildToolsForBackend(AGENT_ID, USER_ID))).toContain('file_read');
  });

  // ─────────────────────────────────────────────────────────────────────
  // 场景6: 模型输出格式错误的 [TOOL_CALL]（实际 SSE 日志复现）
  //   故障: 模型输出 {"name":"file_read"["arguments":...}（[ 替代 ,）
  //         且闭合标签 [/toOL_CALL] 小写 to → JSON.parse 失败 → 工具不执行 → task:completed 空回复
  //   修复后: 容错解析 → 工具正确执行 → 返回结果 → 模型综合回答 → completed
  // ─────────────────────────────────────────────────────────────────────
  it('场景6: 模型输出格式错误的 [TOOL_CALL]（[替代逗号 + 小写闭合标签），工具仍被正确解析执行', async () => {
    const convId = 'conv_test_scene6';
    hoisted.conversations[convId] = { id: convId, user_id: USER_ID, title: '分析今年哪些手机值得入手', agent_id: AGENT_ID, platform_id: PLATFORM_ID, model_id: MODEL_ID };

    // 第1轮：模型输出两个 web_search，JSON 格式错误（[ 替代 ,），闭合标签大小写错误
    // 这是用户 SSE 日志中的确切输出
    hoisted.llmChunksQueue.push([
      { delta: { reasoningContent: '用户想了解今年哪些手机值得入手。这是一个购物建议类的问题，需要我搜索最新的信息来给出建议。让我先搜索一下相关信息。\n' } },
      { delta: { content: '\n\n[TOOL_CALL]{"name":"file_read"["arguments":{"path":"2026年最值得入手的手机推荐","timeRange":"month"}}[/TOOL_CALL]\n[TOOL_CALL]{"name":"file_read"["arguments":{"path":"2026年旗舰手机对比评测 性价比推荐","timeRange":"month"}}[/toOL_CALL]' } },
    ]);
    // 第2轮：模型收到两个搜索结果后综合回答
    hoisted.llmChunksQueue.push([
      { delta: { content: '根据搜索结果，2026年值得入手的手机推荐如下：\n\n1. **iPhone 17 Pro Max** - 苹果年度旗舰\n2. **华为 Mate 70 Pro** - 国产旗舰\n3. **小米 17 Pro** - 性价比之选' } },
    ]);

    const taskId = createTask({ conversationId: convId, userId: USER_ID, platformId: PLATFORM_ID, modelId: MODEL_ID, userContent: '分析今年哪些手机值得入手', agentId: AGENT_ID });
    const { events, unsubscribe } = collectEvents(taskId);
    const result = await waitForTaskDone(taskId);
    unsubscribe();

    // 任务完成（不是直接空回复 task:completed）
    expect(result.status, result.error).toBe('completed');
    expect(events.some(e => e.type === 'task:completed')).toBe(true);
    expect(events.some(e => e.type === 'task:error')).toBe(false);

    // tool_call 事件被发送（工具被解析出来）
    const toolCallEvents = events.filter(e => e.type === 'tool_call');
    expect(toolCallEvents.length).toBeGreaterThanOrEqual(1);
    const toolCalls = toolCallEvents[0].toolCalls;
    expect(toolCalls.length).toBe(2); // 两个 file_read 都被解析
    expect(toolCalls[0].function.name).toBe('file_read');
    expect(toolCalls[1].function.name).toBe('file_read');

    // 两个工具都被执行并返回结果
    const toolResults = events.filter(e => e.type === 'tool:result');
    expect(toolResults.length).toBe(2);
    expect(toolResults[0].toolName).toBe('file_read');
    expect(toolResults[1].toolName).toBe('file_read');
    expect(toolResults[0].result).toContain('iPhone 17');
    expect(toolResults[1].result).toContain('iPhone 17');

    // 流程走到了第2轮（模型综合回答）
    const steps = events.filter(e => e.type === 'step');
    expect(steps.length).toBeGreaterThanOrEqual(2);
  });
});
