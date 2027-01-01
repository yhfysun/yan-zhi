/**
 * 消息分轮（`buildMessageRounds`）行为测试 —— 回归「任务后期内容区整页空白」（2026-10-12）
 *
 * 背景（用户实报）：
 *   「还有这个内容区域不显示了？」（截图：任务运行中 · 已用时 26:48，左侧聊天区空白）
 *
 * 根因（CDP 直连渲染进程 + 后端接口对照，双重实测）：
 *   前端首拉 50 条（`HISTORY_PAGE_SIZE`）。子智能体（`call_agent`）执行期会产生**海量子消息**
 *   （`parent_tool_call_id` 非空），把"最新 50 条"填满 ⇒ 首页里**没有任何主链路 `user`**。
 *   旧分轮逻辑只在 `role === 'user'` 时建 `currentRound` ⇒ `currentRound` 恒为 null ⇒
 *   下面的 `if (!currentRound) continue` **把整页消息全部丢弃** ⇒ `rounds = 0` ⇒ 白屏。
 *
 * 实测铁证（会话 c11dfe7b）：
 *   · 渲染层：`store.currentMessages.length = 353` 而 `messageRounds.length = 0`；
 *     `.messages` 容器只剩一个 `history-sentinel`，一条消息都没渲染。
 *   · 接口 `limit=50`（前端首拉值）：返回 50 条 = `assistant+sub: 25` + `tool+sub: 25`，
 *     **0 条主链路 user、0 条主链路 assistant**。
 *   · 对照 `limit=400`：才有 1 条主链路 user（idx 10）。
 *
 * ★★★ 为什么必须行为级跑真函数、而不是 grep 源码：
 *   本项目反复栽在"断言存在 ≠ 断言生效"（见 browser-bridge-direct.test.ts 的变异实测：
 *   只断言符号时把条件改成 `if (false)` 仍通过）。本 bug 恰恰是**分支全在、逻辑失效**
 *   —— `if (!currentRound) continue` 那行在旧实现里确实存在，grep 必然全绿却抓不到东西。
 *   ⇒ 必须真的喂"无 user 的一页"进去，看 rounds 出来几个。
 */
import { describe, it, expect } from 'vitest';
import { buildMessageRounds, stepRenderRange, ROUND_STEP_RENDER_LIMIT, findLiveSubAgentRound, type MessageRound } from './message-rounds';

/** 宽松构造消息（只给被测逻辑关心的字段） */
const M = (over: Record<string, any>) => ({ id: 'm' + Math.random().toString(36).slice(2, 8), role: 'assistant', content: '', ...over }) as any;
const isToolError = (c: string) => /error|失败/i.test(c || '');

const build = (msgs: any[]): MessageRound[] => buildMessageRounds(msgs, isToolError);

describe('① ★★★ 页内没有主链路 user 时，必须仍能分轮（本次白屏根因）', () => {
  it('★★★ 全是「主链路 assistant + tool」（无 user）→ rounds 必须为 1，不能为 0', () => {
    const msgs = [
      M({ id: 'a1', role: 'assistant', toolCalls: [{ id: 'c1', function: { name: 'browser_click' } }] }),
      M({ id: 't1', role: 'tool', toolCallId: 'c1', content: 'ok' }),
      M({ id: 'a2', role: 'assistant', content: '完成' }),
    ];
    const rounds = build(msgs);
    expect(
      rounds.length,
      '★★★ rounds=0 ⇒ 内容区整页空白（用户实报"内容区域不显示了"）。' +
      '根因：分轮逻辑把"页内有 user"当成了开轮的必要条件 —— 而分页首拉不保证这一点。',
    ).toBe(1);
    expect(rounds[0].user, '★ 无轮头时 user 应为 null（渲染层已 v-if 守卫，不会出空气泡）').toBeNull();
    expect(rounds[0].steps.length, '★ 页内的 assistant 步骤应被完整保留').toBeGreaterThanOrEqual(1);
  });

  it('★★★ 复刻本次现场：50 条全是子智能体消息 → 不崩、不抛异常，且降级渲染（不能整页空白）', () => {
    // 25 组 assistant+sub / tool+sub（子消息的父 step 不在本页 → 旧逻辑全部丢弃）
    const msgs: any[] = [];
    for (let i = 0; i < 25; i++) {
      msgs.push(M({ id: 'as' + i, role: 'assistant', parentToolCallId: 'parent-missing', toolCalls: [{ id: 'sc' + i }] }));
      msgs.push(M({ id: 'ts' + i, role: 'tool', parentToolCallId: 'parent-missing', toolCallId: 'sc' + i, content: 'x' }));
    }
    let rounds: MessageRound[] = [];
    expect(() => { rounds = build(msgs); }, '★ 不得抛异常（分轮里任何未捕获异常都会让 computed 抛 → 整块 UI 崩）').not.toThrow();
    // 父步骤不在本页 → 降级为普通步骤渲染；整页丢弃就是"会话内容看不到"的真凶
    expect(rounds.length, '★ 纯子消息页不能 0 轮（0 轮 = 整片空白）').toBe(1);
    expect(rounds[0].steps.length).toBe(25);
  });

  it('★★★ 子智能体消息 + 主链路消息混合（真实场景）→ 主链路部分必须渲染出来', () => {
    const msgs = [
      // 前 6 条是子消息（父 step 不在本页）
      M({ id: 'as1', role: 'assistant', parentToolCallId: 'gone', toolCalls: [{ id: 'c9' }] }),
      M({ id: 'ts1', role: 'tool', parentToolCallId: 'gone', toolCallId: 'c9', content: 'r' }),
      M({ id: 'as2', role: 'assistant', parentToolCallId: 'gone', toolCalls: [{ id: 'c10' }] }),
      M({ id: 'ts2', role: 'tool', parentToolCallId: 'gone', toolCallId: 'c10', content: 'r' }),
      // 主链路（无 user 轮头）
      M({ id: 'ma1', role: 'assistant', toolCalls: [{ id: 'mc1', function: { name: 'browser_navigate' } }] }),
      M({ id: 'mt1', role: 'tool', toolCallId: 'mc1', content: '已导航' }),
      M({ id: 'ma2', role: 'assistant', content: '好的，已完成' }),
    ];
    const rounds = build(msgs);
    expect(rounds.length, '★★★ 主链路消息必须能渲染（本次白屏的直接表现就是它们被整片丢弃）').toBe(1);
    expect(rounds[0].user).toBeNull();
    const allToolCallIds = rounds[0].allToolCalls.map((tc: any) => tc.id);
    expect(allToolCallIds, '★ 主链路的工具调用应保留').toContain('mc1');
    expect(rounds[0].finalAssistant?.content, '★ 收尾的纯文本 assistant 应被提为 finalAssistant').toBe('好的，已完成');
  });
});

describe('② 有 user 轮头时行为必须与旧实现逐字等价（防回归）', () => {
  it('★★ user 在首位 → 1 轮，且 user 正确挂上', () => {
    const msgs = [
      M({ id: 'u1', role: 'user', content: '帮我查一下' }),
      M({ id: 'a1', role: 'assistant', toolCalls: [{ id: 'c1' }] }),
      M({ id: 't1', role: 'tool', toolCallId: 'c1', content: 'ok' }),
      M({ id: 'a2', role: 'assistant', content: '查完了' }),
    ];
    const rounds = build(msgs);
    expect(rounds.length).toBe(1);
    expect(rounds[0].user?.id, '★ 正常页的轮头不得被兜底分支覆盖').toBe('u1');
  });

  it('★★ 两个 user → 2 轮，各自归属正确', () => {
    const msgs = [
      M({ id: 'u1', role: 'user', content: 'q1' }),
      M({ id: 'a1', role: 'assistant', content: 'a1' }),
      M({ id: 'u2', role: 'user', content: 'q2' }),
      M({ id: 'a2', role: 'assistant', content: 'a2' }),
    ];
    const rounds = build(msgs);
    expect(rounds.length).toBe(2);
    expect(rounds[0].user?.id).toBe('u1');
    expect(rounds[1].user?.id).toBe('u2');
  });

  it('★★★ 页首有孤儿 assistant、页中才有 user → 孤儿归兜底轮，user 之后开新轮', () => {
    const msgs = [
      M({ id: 'a0', role: 'assistant', content: '上一轮的尾巴' }),
      M({ id: 'u1', role: 'user', content: '新问题' }),
      M({ id: 'a1', role: 'assistant', content: '新回答' }),
    ];
    const rounds = build(msgs);
    expect(rounds.length, '★ 孤儿 + 正常轮 = 2 轮（孤儿不得被丢弃，否则页首内容凭空消失）').toBe(2);
    expect(rounds[0].user, '★ 第一轮是兜底轮').toBeNull();
    expect(rounds[1].user?.id, '★ 第二轮是真正的轮头').toBe('u1');
  });
});

describe('③ 边界：空 / system / 压缩标记', () => {
  it('★ 空数组 → 0 轮（不硬造空轮）', () => {
    expect(build([]).length).toBe(0);
  });

  it('★ 只有 system（无 user 无 assistant）→ 0 轮', () => {
    expect(build([M({ role: 'system', content: 'sys' })]).length).toBe(0);
  });

  it('★★ 压缩标记（system+compactMarker）附到当前轮，不单独成轮', () => {
    const msgs = [
      M({ id: 'u1', role: 'user', content: 'q' }),
      M({ id: 's1', role: 'system', compactMarker: { coveredCount: 10, keptCount: 2, tokens: 100 } }),
      M({ id: 'a1', role: 'assistant', content: 'a' }),
    ];
    const rounds = build(msgs);
    expect(rounds.length).toBe(1);
    expect(rounds[0].compactMarkers?.length, '★ 压缩标记必须被提到轮上（压缩有损，不该隐形）').toBe(1);
  });

  it('★ 页首孤立 tool（无任何 assistant）→ 丢弃且不崩（tool 必属于某个 assistant）', () => {
    const msgs = [M({ id: 't0', role: 'tool', toolCallId: 'nope', content: 'x' })];
    let rounds: MessageRound[] = [];
    expect(() => { rounds = build(msgs); }).not.toThrow();
    expect(rounds.length, '★ 无归属的 tool 不该开轮').toBe(0);
  });

  it('★ 工具结果错误标记按注入的 isToolError 判定', () => {
    const msgs = [
      M({ id: 'a1', role: 'assistant', toolCalls: [{ id: 'c1' }] }),
      M({ id: 't1', role: 'tool', toolCallId: 'c1', content: '执行失败 error' }),
    ];
    const rounds = build(msgs);
    const res = rounds[0]?.steps[0]?.toolResults?.[0];
    expect(res?.isError, '★ 注入的 isToolError 必须被真正使用').toBe(true);
  });
});

describe('④ 源码契约：不得退回"必须有 user 才开轮"', () => {
  it('★★★ 主链路 assistant 分支必须有兜底建轮（防回归到本次白屏）', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const src = readFileSync(join(__dirname, 'message-rounds.ts'), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|[^:])\/\/.*$/gm, '$1');
    // ★ 锚点选法：文件里有两处 `msg.role === 'assistant'`（子智能体分支 + 主链路分支）。
    //   不去数第几处 —— 改用**主链路独有的后续标记** `currentRound.allToolCalls.push` 反推：
    //   主链路 assistant 分支必然在它之前、且是距离它最近的 assistant 分支。
    const push = src.indexOf('currentRound.allToolCalls.push');
    expect(push, '未找到主链路标记 allToolCalls.push').toBeGreaterThanOrEqual(0);
    const mainIdx = src.lastIndexOf("msg.role === 'assistant'", push);
    expect(mainIdx, '未定位到主链路 assistant 分支').toBeGreaterThanOrEqual(0);
    const seg = src.slice(mainIdx, push);
    expect(
      seg,
      '★★★ 主链路 assistant 分支缺"无轮时兜底建轮" —— 分页首拉不保证页内有 user，' +
      '退回 `if (!currentRound) continue` 会让整页消息被丢弃 ⇒ 内容区白屏（2026-10-12 实锤）。',
    ).toMatch(/if\s*\(!currentRound\)\s*currentRound\s*=\s*\{/);
  });

  it('★★ useChat 不得再内联分轮实现（唯一实现必须在 message-rounds.ts）', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const src = readFileSync(join(__dirname, 'useChat.ts'), 'utf8');
    expect(src, '★ 未调用抽出的纯函数').toMatch(/buildMessageRounds\(/);
    expect(
      src,
      '★ useChat 里又出现了 `const stepByToolCallId = new Map` —— 分轮实现被复制回来了（两份实现必然漂移）',
    ).not.toMatch(/stepByToolCallId/);
  });
});

describe('⑤ 单轮步骤渲染窗口（长任务一跑界面卡死）', () => {
  it('步骤数不超过上限时全量渲染', () => {
    // Arrange
    const total = 12;

    // Act
    const range = stepRenderRange(total, false, 40);

    // Assert
    expect(range).toEqual({ start: 0, end: 12 });
  });

  it('步骤数超过上限时只渲染末尾 limit 步', () => {
    // Arrange
    const total = 193;

    // Act
    const range = stepRenderRange(total, false, 40);

    // Assert
    expect(range).toEqual({ start: 153, end: 193 });
  });

  it('用户主动展开后恢复全量', () => {
    // Arrange
    const total = 193;

    // Act
    const range = stepRenderRange(total, true, 40);

    // Assert
    expect(range).toEqual({ start: 0, end: 193 });
  });

  it('空轮次返回空区间', () => {
    expect(stepRenderRange(0, false, 40)).toEqual({ start: 0, end: 0 });
  });

  it('负数步骤数按 0 处理（脏数据不产生负下标）', () => {
    expect(stepRenderRange(-5, false, 40)).toEqual({ start: 0, end: 0 });
  });

  it('limit 非法（0 / 负数）时至少渲染最后 1 步，避免整轮变空', () => {
    expect(stepRenderRange(10, false, 0)).toEqual({ start: 9, end: 10 });
    expect(stepRenderRange(10, false, -3)).toEqual({ start: 9, end: 10 });
  });

  it('默认上限是 ROUND_STEP_RENDER_LIMIT（40）', () => {
    const range = stepRenderRange(100, false);
    expect(range.end - range.start).toBe(ROUND_STEP_RENDER_LIMIT);
  });
});

describe('⑥ 父步骤不在本页的子智能体消息不能整页丢弃（会话内容空白）', () => {
  it('★★★ 一页全是子智能体消息且父步骤缺失 → 仍要产出可渲染的轮次', () => {
    // 分页首拉 limit=50 经常整页都是子智能体尾部消息，父 call_agent 步骤在更早的页
    const msgs = [
      M({ id: 'a1', role: 'assistant', parentToolCallId: 'parent-1', subAgentId: 'sa1', toolCalls: [{ id: 'c1', function: { name: 'browser_click' } }] }),
      M({ id: 't1', role: 'tool', parentToolCallId: 'parent-1', subAgentId: 'sa1', toolCallId: 'c1', content: 'ok' }),
      M({ id: 'a2', role: 'assistant', parentToolCallId: 'parent-1', subAgentId: 'sa1', content: '完成' }),
    ];
    const rounds = build(msgs);
    expect(rounds.length, '★ rounds=0 ⇒ 左侧会话内容整片空白').toBe(1);
    expect(rounds[0].steps.length, '★ 子智能体步骤必须降级渲染').toBeGreaterThan(0);
    expect(rounds[0].steps[0].toolResults[0]?.content).toBe('ok');
  });
});

describe('⑦ findLiveSubAgentRound：主内容区要能看出「子智能体正在干啥」', () => {
  // 用户实报（2026-10-24 截图）：子智能体跑起来后主内容区只剩一个「…」，
  // 完全不知道它在干什么 —— 本轮改动就是按 runningToolCallIds 把它摊到主内容区。
  const parentWithSub = () => build([
    M({ id: 'a1', role: 'assistant', toolCalls: [{ id: 'call-1', function: { name: 'call_agent' } }] }),
    M({ id: 'sa1', role: 'assistant', parentToolCallId: 'call-1', subAgentId: 'agentA', subAgentName: '抖音运营助手', subAgentDepth: 1, content: '我先看页面' }),
  ]);

  it('★★★ 运行中（isRunning 命中 parentToolCallId）→ 返回该子智能体块', () => {
    const rounds = parentWithSub();
    const live = findLiveSubAgentRound(rounds[0], (id) => id === 'call-1');
    expect(live, '★ 取不到 ⇒ 渲染层退回三点省略号，用户又看不见子智能体在做什么').toBeTruthy();
    expect(live!.subAgentName).toBe('抖音运营助手');
    expect(live!.steps.length).toBe(1);
  });

  it('已结束（isRunning 全 false）→ 返回 null（不能把历史过程当实时展示）', () => {
    const rounds = parentWithSub();
    expect(findLiveSubAgentRound(rounds[0], () => false)).toBeNull();
  });

  it('只认正在跑的那个：两个 call_agent 一前一后时返回运行中的那个', () => {
    const rounds = build([
      M({ id: 'a1', role: 'assistant', toolCalls: [{ id: 'call-1' }, { id: 'call-2' }] }),
      M({ id: 't1', role: 'tool', toolCallId: 'call-1', content: '第一批结果' }),
      M({ id: 't2', role: 'tool', toolCallId: 'call-2', content: '第二批结果' }),
      M({ id: 'sa1', role: 'assistant', parentToolCallId: 'call-1', subAgentId: 'A', content: '旧' }),
      M({ id: 'sa2', role: 'assistant', parentToolCallId: 'call-2', subAgentId: 'B', content: '新' }),
    ]);
    const live = findLiveSubAgentRound(rounds[0], (id) => id === 'call-2');
    expect(live?.subAgentId).toBe('B');
  });

  it('没有任何子智能体消息 → null（普通工具轮不该渲染这个块）', () => {
    const rounds = build([
      M({ id: 'a1', role: 'assistant', toolCalls: [{ id: 'call-1', function: { name: 'browser_click' } }] }),
    ]);
    expect(findLiveSubAgentRound(rounds[0], () => true)).toBeNull();
  });
});

describe('数据看板契约提到回合级（2026-10-26）', () => {
  it('dataView 挂在工具调用那一步、最终正文是另一条消息 → 回合仍保留 dataView', () => {
    const rounds = build([
      M({ id: 'u1', role: 'user', content: '图表展示' }),
      M({
        id: 'a1',
        role: 'assistant',
        toolCalls: [{ id: 'c1', function: { name: 'data_query_view' } }],
        dataView: { table: 'conversation', title: '智能体看板' },
      }),
      M({ id: 't1', role: 'tool', toolCallId: 'c1', content: 'ok' }),
      M({ id: 'a2', role: 'assistant', content: '看板已内嵌' }),
    ]);
    expect(rounds).toHaveLength(1);
    expect(rounds[0].dataView?.table).toBe('conversation');
    expect(rounds[0].dataView?.title).toBe('智能体看板');
    expect(rounds[0].finalAssistant?.content).toBe('看板已内嵌');
  });

  it('两条消息各带看板 → 回合累计两张，dataView 只作兼容保留最后一张', () => {
    const rounds = build([
      M({ id: 'u1', role: 'user', content: '看板' }),
      M({ id: 'a1', role: 'assistant', dataView: { table: 't1', title: 'A' } }),
      M({ id: 'a2', role: 'assistant', dataView: { table: 't2' } }),
    ]);
    expect(rounds[0].dataViews).toEqual([
      { table: 't1', title: 'A' },
      { table: 't2' },
    ]);
    expect(rounds[0].dataView?.table).toBe('t2');
  });

  it('同一消息带多张卡（dataViews）→ 按顺序累计，不再互相覆盖', () => {
    const rounds = build([
      M({ id: 'u1', role: 'user', content: '三个看板' }),
      M({
        id: 'a1',
        role: 'assistant',
        toolCalls: [{ id: 'c1', function: { name: 'data_query_view' } }],
        dataViews: [{ base: 'select 1', title: '一' }, { base: 'select 2', title: '二' }, { base: 'select 3', title: '三' }],
      }),
      M({ id: 't1', role: 'tool', toolCallId: 'c1', content: 'ok' }),
      M({ id: 'a2', role: 'assistant', content: '完成' }),
    ]);
    expect(rounds[0].dataViews?.map((v) => v.title)).toEqual(['一', '二', '三']);
    expect(rounds[0].dataView?.title).toBe('三');
  });
});

/** ⑨ 多模型归因与程序消息身份（2027-01-01 用户实报：备用模型切换看不到、程序消息挂主模型胶囊） */
describe('⑨ 本轮实际模型清单与工具归因', () => {
  it('★★★ 一轮内主模型 + 备用模型 → modelIds 按首次出现顺序去重，工具步骤各自带 modelId', () => {
    const rounds = build([
      M({ id: 'u1', role: 'user', content: '跑一下' }),
      M({ id: 'a1', role: 'assistant', modelId: 'm-primary', toolCalls: [{ id: 'c1', function: { name: 'file_read' } }] }),
      M({ id: 't1', role: 'tool', toolCallId: 'c1', content: 'ok' }),
      M({ id: 'sw', role: 'assistant', modelId: 'm-backup', content: '↪ 备用模型切换：Flash → Pro' }),
      M({ id: 'a2', role: 'assistant', modelId: 'm-backup', toolCalls: [{ id: 'c2', function: { name: 'file_write' } }] }),
      M({ id: 't2', role: 'tool', toolCallId: 'c2', content: 'ok' }),
      M({ id: 'a3', role: 'assistant', modelId: 'm-backup', content: '完成' }),
    ]);
    expect(rounds).toHaveLength(1);
    expect(rounds[0].modelIds).toEqual(['m-primary', 'm-backup']);
    const toolSteps = rounds[0].steps.filter((s) => s.toolCalls.length);
    expect(toolSteps.map((s) => s.modelId)).toEqual(['m-primary', 'm-backup']);
    expect(rounds[0].finalAssistant?.modelId).toBe('m-backup');
  });

  it('★★★ 程序生成消息（无 modelId）不产生模型清单，finalAssistant 也不冒充模型', () => {
    const rounds = build([
      M({ id: 'u1', role: 'user', content: '问一句' }),
      M({ id: 'p1', role: 'assistant', content: '（调用失败：模型服务不可达）' }),
    ]);
    expect(rounds[0].modelIds).toEqual([]);
    expect(rounds[0].finalAssistant?.modelId).toBeUndefined();
  });

  it('子智能体步骤的模型也纳入本轮清单（去重）', () => {
    const rounds = build([
      M({ id: 'u1', role: 'user', content: '委托' }),
      M({ id: 'a1', role: 'assistant', modelId: 'm-parent', toolCalls: [{ id: 'call1', function: { name: 'call_agent' } }] }),
      M({ id: 's1', role: 'assistant', parentToolCallId: 'call1', modelId: 'm-sub', content: '子智能体产出' }),
      M({ id: 't1', role: 'tool', toolCallId: 'call1', content: '子智能体已完成' }),
      M({ id: 'a2', role: 'assistant', modelId: 'm-parent', content: '汇总完成' }),
    ]);
    expect(rounds[0].modelIds).toEqual(['m-parent', 'm-sub']);
  });
});
