// 页面内对话（P0）的任务通道：按 tab 的状态表 + 会话解析 + `/llm/tasks` 发送 + SSE 归约。
//
// 会话怎么选（P0 关键决策，依据方案 §4.6 与 `apps/desktop/browser-target.cjs`）：
//   · preview 空间（对话右栏）：**复用当前会话**。那页归本会话所有（或其可见页），
//     换成任何别的会话都会被"跨会话认页"闸门挡住 —— 这是既有安全模型的必然结果。
//   · page 空间（/browser 独立页）：新建**本 tab 的专用会话**（内置「浏览器操作助手」a_builtin_page_agent）。
//     page 空间的 tab 永不被任何会话认领（main.cjs:370 只为 preview 空间登记归属），
//     所以模型不能传 tabId，只能靠"未锚定 + 建页类动作回落当前可见页"绑定 —— 提示词里已写明
//     （见 utils/pageContext.ts 的 buildPageTaskPrompt）。
//
// 消息可见性：面板内自己渲染（"对话不会保存"的体验），但**任务确实落在会话里**——
//   自建会话收尾后用服务端消息列表覆盖本地（对齐真相）；共用主会话时**不覆盖**，
//   否则会把整个任务的消息倒进这个小面板。

import { defineStore } from 'pinia';
import { ref } from 'vue';
import { api, API_BASE, buildRequestHeaders } from '../api/client';
import { consumeSseStream } from '../utils/sse';
import { useSettingsStore } from './settings';
import { usePlatformStore } from './platform';
import { buildPageTaskPrompt, collectPageContext, hostOf, isRealPageUrl, type ContextTabLike } from '../utils/pageContext';
// 来源标记唯一出口（core）：本 store 不自造 'browser-page' 字面量
import { CONV_SOURCE_BROWSER_PAGE, type ConversationSourceMeta } from '@yan-zhi/core';
import { toSessions, type PageChatSession } from '../utils/pageChatHistory';
import {
  addErrorNote, addMessage, addUserEcho, applyTaskEvent, createChatState, replaceMessagesFromServer,
  resetChatState, humanizeError, type PageChatState,
} from './page-chat-state';

/** page 空间自建会话用的智能体：内置「浏览器操作助手」（apps/server/src/db.ts:2209） */
export const PAGE_CHAT_AGENT_ID = 'a_builtin_page_agent';

export interface PageChatSendInput {
  tabId: string;
  /** 当前 tab（只取 url/title） */
  tab: ContextTabLike;
  question: string;
  /** 面板里展示的文字；缺省与 question 相同。用于批注等机器可读上下文。 */
  displayText?: string;
  /**
   * 已存在的会话 id（preview 空间传当前会话；page 空间留空 ⇒ 自建专用会话）。
   * 传了 = 共用会话（不覆盖本地消息）；留空 = 自建（收尾按服务端对齐）。
   */
  convId?: string;
  /** 会话的智能体：preview 空间传当前会话的 agentId；留空时自建会话用 PAGE_CHAT_AGENT_ID */
  agentId?: string;
  /** 发送时面板里的标签页数量（P0.1 漂移检测：执行期间多出标签页 ⇒ 结果可能来自另一页） */
  tabCount?: number;
}

export type PageChatSendResult = { ok: true } | { ok: false; msg: string };

export const usePageChatStore = defineStore('page-chat', () => {
  /** 按 tab 隔离的状态表（响应式；纯逻辑在 page-chat-state.ts） */
  const states = ref<Record<string, PageChatState>>({});
  /** 每个 tab 在跑任务的 AbortController（关 tab / 卸载 / 用户点停止都能收口） */
  const aborts = new Map<string, AbortController>();
  /**
   * 请求 BrowserPanel 打开页面对话面板（game 窗口执行条与面板是兄弟组件）。
   * 每次递增 seq，BrowserPanel watch 后直接 setPageChatOpen(true)，不依赖 localStorage 事件。
   */
  const dockOpenRequest = ref<{ tabId: string; seq: number }>({ tabId: '', seq: 0 });

  function requestDockOpen(tabId = ''): void {
    dockOpenRequest.value = {
      tabId: String(tabId || ''),
      seq: dockOpenRequest.value.seq + 1,
    };
  }

  function stateOf(tabId: string): PageChatState {
    if (!tabId) throw new Error('pageChat: tabId 必填');
    if (!states.value[tabId]) states.value[tabId] = createChatState(tabId);
    return states.value[tabId];
  }

  /** 该 tab 是否已有对话内容（UI 决定要不要渲染面板主体） */
  function hasChat(tabId: string): boolean {
    const s = states.value[tabId];
    return !!s && (s.messages.length > 0 || s.streaming);
  }

  /** 某个 tab 是否正在跑（UI 禁用发送 / 显示停止） */
  function isStreaming(tabId: string): boolean {
    return !!states.value[tabId]?.streaming;
  }

  /** 关 tab：中止在跑的任务并**丢弃该 tab 的整个对话状态**（"关闭标签页后即清除"） */
  function dropTab(tabId: string): void {
    aborts.get(tabId)?.abort();
    aborts.delete(tabId);
    delete states.value[tabId];
  }

  /** 面板卸载：全部中止 + 清空（避免"关掉页面还在烧 token"） */
  function dropAll(): void {
    for (const id of Object.keys(states.value)) dropTab(id);
  }

  /**
   * 往面板里塞一条**本地**消息（不参与流式、不进会话）：
   * 脚本型指令的执行结果、一次性提示等都走这里 —— 它们不是模型的回复。
   */
  function note(tabId: string, content: string, isError = false): void {
    const s = stateOf(tabId);
    if (isError) { addErrorNote(s, content); return; }
    addMessage(s, {
      id: `local-note-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      role: 'assistant', content, createdAt: Date.now(),
    });
  }

  /**
   * 用户手动清空当前页对话。
   * ★ 2026-12-13 修正「清空按钮没用」：默认 detach=true —— 清屏**同时断开会话绑定**，
   *   下一次发送走新建，服务端历史不再被拉回（旧实现只清屏、保留 conversationId，
   *   下次 send 复用同一会话 + 收尾 refreshFromServer 又把全部历史拉回来 ⇒ "清空没用"）。
   * @param detach true=断上下文开新线程（默认）；false=仅清屏保留会话（兼容调用方）
   */
  function clearTab(tabId: string, detach = true): void {
    const s = states.value[tabId];
    if (!s) return;
    if (s.streaming) { aborts.get(tabId)?.abort(); aborts.delete(tabId); }
    resetChatState(s);
    if (detach) {
      s.conversationId = '';
      s.ownConversation = false;
      s.pinnedTabId = '';
    }
  }

  /** 新建对话 = 断旧开新（旧会话仍留在历史里可回溯）。语义对齐 Cursor 的 New Thread。 */
  function newConversation(tabId: string): void {
    clearTab(tabId, true);
  }

  /**
   * P3-6 目标页锁定：把本流钉在 tabId 那一页上（任务期间不许换标签页、不许另开页）。
   *
   * ★ flow 传 `null`（= 缺省共享流）而不是写 `'shared'`：那个字面量在桌面端
   *   `browser-target.cjs` 与后端 `browser-flow-lock.ts` 已各有一份，渲染层再抄第三份必然漂移。
   * ★ 返回**真正钉上**的 tabId（空 = 没钉上）：拿不到 IPC（web 端 / 老 preload / 主进程拒绝）
   *   就是空 —— 面板据此决定漂移提示怎么说，不去声称一个没生效的锁定。
   */
  async function pinTarget(convId: string, tabId: string): Promise<string> {
    const bridge = (globalThis as any)?.window?.electronAPI?.browserView;
    if (!bridge?.pinTarget) return '';
    try {
      const r = await bridge.pinTarget(convId, null, tabId);
      return r && r.ok ? String(tabId) : '';
    } catch { return ''; }
  }

  /** 任务收尾解锁（幂等：没钉过、或已解锁，都是 no-op） */
  function unpinTarget(convId: string): void {
    const bridge = (globalThis as any)?.window?.electronAPI?.browserView;
    if (!bridge?.unpinTarget) return;
    try { void Promise.resolve(bridge.unpinTarget(convId, null)).catch(() => { /* 解锁失败不阻断 UI */ }); } catch { /* ignore */ }
  }

  /** 停止当前页在执行的任务（服务端也终止，避免后台继续烧 token） */
  async function stop(tabId: string): Promise<void> {
    const s = states.value[tabId];
    aborts.get(tabId)?.abort();
    aborts.delete(tabId);
    if (s) { s.streaming = false; for (const m of s.messages) m.streaming = false; }
    const taskId = s?.taskId;
    if (!taskId) return;
    try {
      // ★ 必须走 buildRequestHeaders：打包版授权门禁开启时只带 Authorization 会被 403，
      //   表象是「点停止没反应、任务在服务端继续烧 token」（stream 同理报「SSE 连接失败」）。
      await fetch(`${API_BASE}/llm/tasks/${taskId}/abort`, { method: 'POST', headers: buildRequestHeaders() });
    } catch { /* 网络失败不阻断 UI：本地已停 */ }
    if (s) s.taskId = '';
  }

  /** 面板卸载/切走：中止这些 tab 上在跑的任务（**保留消息**，避免"关掉页面还在烧 token"） */
  function stopTabs(tabIds: string[]): void {
    for (const id of tabIds) void stop(id);
  }

  /** 取默认平台/模型（与运维控制台同口径：设置里的默认项） */
  /** 页面对话的模型覆盖（2026-11-15 用户实报「模型切换也没有」）：null = 跟随全局默认。
   *  会话内存级（不落盘）—— 面板选择器写入，send 时优先于全局默认。 */
  const modelOverride = ref<{ platformId: string; modelId: string; alias: string } | null>(null);
  function setModelOverride(v: { platformId: string; modelId: string; alias: string } | null): void {
    modelOverride.value = v;
  }

  function resolveModel(): { platformId: string; modelId: string } | null {
    // 面板覆盖优先（游戏窗里的页面对话可能想换掉全局那个弱模型）
    if (modelOverride.value) {
      return { platformId: modelOverride.value.platformId, modelId: modelOverride.value.modelId };
    }
    const settings = useSettingsStore().settings;
    const platformStore = usePlatformStore();
    const platform = platformStore.platforms.find((p) => p.id === settings.defaultPlatformId);
    const model = platformStore.models.find((m) => m.id === settings.defaultModelId);
    if (!platform || !model) return null;
    return { platformId: platform.id, modelId: model.id };
  }

  /** 懒创建一个承载本对话的会话（page 空间专用；标题带上站点，便于在会话列表里认出来） */
  async function createOwnConversation(title: string, agentId: string, meta?: ConversationSourceMeta): Promise<string> {
    // ★ 必须带来源标记：这条会话是"浏览器页面对话"（历史入口按它查、会话列表按它打徽标）。
    //   没有标记就只能靠标题前缀猜，用户一改名就失效。
    // ★★ 必须带 permissionMode:'default'（2026-11-15 实测）：不传时服务端 fail-safe 落 readonly，
    //   而 browser_click / browser_run_loop 都是写类工具 → 首次调用弹授权卡；可本会话
    //   只在页面对话面板里消费（主窗没打开它、面板也不渲染授权卡）→ 无人应答 → 一律被拒。
    //   用户实测原话：「点击被拒绝了——当前是只读权限会话」。页面对话的产品语义就是
    //   "让它在这一页上做点什么"，浏览器写操作是本体能力，不是越权，故 default 档起步。
    const r = await api.post<any>('/conversations', {
      title, agentId, source: CONV_SOURCE_BROWSER_PAGE, sourceMeta: meta || undefined,
      permissionMode: 'default',
    });
    if ('error' in r) throw new Error(r.error);
    const id = (r.data as any)?.id;
    if (!id) throw new Error('创建会话失败：返回体缺少 id');
    return String(id);
  }

  /** 自建会话收尾：用服务端消息列表覆盖本地（工具步骤/子智能体消息一并呈现）。返回是否真读到了 */
  async function refreshFromServer(state: PageChatState): Promise<boolean> {
    try {
      const r = await api.get<any[]>(`/conversations/${state.conversationId}/messages`);
      if ('data' in r && Array.isArray(r.data)) {
        replaceMessagesFromServer(state, r.data);
        return true;
      }
      return false;
    } catch { return false; }   // 拉取失败就保留本地视图，不影响可用性
  }

  /** 订阅任务 SSE，逐条归约到该 tab 的状态里 */
  async function subscribeTask(state: PageChatState, taskId: string, ac: AbortController): Promise<void> {
    // ★ 必须走 buildRequestHeaders（补 x-license）：授权门禁（打包版恒开）下裸 Bearer 会被 403，
    //   send() 里 catch 到的就是那句没信息量的「SSE 连接失败」——用户视角「页面对话根本用不了」。
    const resp = await fetch(`${API_BASE}/llm/tasks/${taskId}/stream?since=0`, {
      headers: buildRequestHeaders(),
      signal: ac.signal,
    });
    if (!resp.ok || !resp.body) throw new Error('SSE 连接失败');
    await consumeSseStream(resp.body, (payload) => {
      let event: any;
      try { event = JSON.parse(payload); } catch { return; }
      // 终态（completed/error/aborted）→ 返回 false 让 sse 层停止读流；其余返回 undefined 继续
      return applyTaskEvent(state, event) ? undefined : false;
    });
    for (const m of state.messages) m.streaming = false;
    state.streaming = false;
  }

  /**
   * 发一条页面内对话：装配页面上下文 → 起任务 → 流式回填。
   * 失败一律落成面板里的提示气泡（不静默）。
   */
  /**
   * 就地代玩的会话入口（2026-11-15）：拿到（必要时懒创建）本 tab 的页面对话会话。
   * 消费方两个：send() 的自建分支、游戏执行条「交给智能体代玩」（用户拍板：
   * 游戏模式 = 进游戏页就地让 AI 代玩，**不再要求用户跑回主窗聊天页**）。
   * 返回会话 id；创建失败抛错由调用方提示。
   */
  async function ensureOwnConversation(
    tabId: string, tab: { url?: string; title?: string }, agentId?: string,
  ): Promise<string> {
    const state = stateOf(tabId);
    if (state.conversationId) return state.conversationId;
    const aid = String(agentId || '') || PAGE_CHAT_AGENT_ID;
    const url = String(tab?.url || '');
    const convId = await createOwnConversation(
      `浏览器 · ${hostOf(url) || '页面'}`, aid,
      // 来源附加信息：站点/地址落库，历史列表才能显示"哪一页"、才能做"只看本站"
      { url, host: hostOf(url), scope: 'page' },
    );
    state.conversationId = convId;
    state.ownConversation = true;
    return convId;
  }

  async function send(input: PageChatSendInput): Promise<PageChatSendResult> {
    const { tabId, tab, question } = input;
    const text = String(question || '').trim();
    if (!text) return { ok: false, msg: '请输入要问的内容' };
    if (!isRealPageUrl(String(tab?.url || ''))) return { ok: false, msg: '先打开一个网页，再对话' };

    const state = stateOf(tabId);
    if (state.streaming) return { ok: false, msg: '这一页正在执行上一条，等它结束或点停止' };

    const model = resolveModel();
    if (!model) {
      const msg = '请先在「设置」配置默认平台与模型（页面内对话需要）';
      addErrorNote(state, msg);
      return { ok: false, msg };
    }

    // 会话解析：
    //   · 显式传了 convId（preview 空间 = 当前主会话）⇒ 共用那一个；
    //   · 没传 ⇒ 用**本 tab 已有的**专用会话；确实没有才新建。
    // ★ "复用"这一步不能省：此前没传就一律新建，于是 /browser 里**每发一句就多出一条会话**
    //   （历史列表被一句一条的会话灌满、"本页专属会话"名不副实、每次发送都从零上下文开始）。
    let convId = String(input.convId || '');
    let own = false;
    let agentId = String(input.agentId || '');
    try {
      if (convId) {
        own = false;                     // 共用主会话（preview 空间）
      } else if (state.conversationId) {
        convId = state.conversationId;   // 复用本 tab 的专用会话（含"历史"里打开的）
        own = true;
      } else {
        agentId = agentId || PAGE_CHAT_AGENT_ID;
        convId = await ensureOwnConversation(tabId, tab, agentId);
        own = true;
      }
    } catch (e: any) {
      const msg = `创建会话失败：${e?.message || e}`;
      addErrorNote(state, msg);
      return { ok: false, msg };
    }
    state.conversationId = convId;
    state.ownConversation = own;

    addUserEcho(state, String(input.displayText || '').trim() || text);
    state.streaming = true;
    state.lastError = '';
    // P0.1 漂移检测的基线：这条消息是**对哪一页**说的
    state.targetUrl = String(tab?.url || '');
    state.targetTabCount = Number(input.tabCount || 0);
    const ac = new AbortController();
    aborts.set(tabId, ac);

    // ★★★ P3-6 目标页锁定（2026-10-16）：把本流钉在**用户此刻指的那一页**上。
    //   与漂移检测的基线同时置位 —— 锁定与基线必须看**同一页**，否则提示会说"跑偏"而其实没跑。
    //   主进程拿到锁之后的语义见 browser-target.cjs：换页类动作（new_tab/switch_tab）直接拒绝，
    //   无显式 tabId 的动作一律落在锁定页（不再回落"用户当前在看的那一页"）。
    state.pinnedTabId = await pinTarget(convId, tabId);

    try {
      // 上下文在**发送前**现采一次（L0~L2；读取失败会如实标注，不假装页面是空的）
      const ctx = await collectPageContext(tabId, tab);
      const userContent = buildPageTaskPrompt({ question: text, ctx });
      const appSettings = useSettingsStore().settings;
      const res = await api.post<any>('/llm/tasks', {
        conversationId: convId,
        platformId: model.platformId,
        modelId: model.modelId,
        userContent,
        agentId: agentId || null,
        workspaceDir: appSettings.workspaceDir || undefined,
      });
      if ('error' in res) throw new Error(res.error);
      const taskId = (res.data as any)?.taskId;
      if (!taskId) throw new Error('任务创建失败：返回体缺少 taskId');
      state.taskId = String(taskId);
      await subscribeTask(state, state.taskId, ac);
      return { ok: true };
    } catch (e: any) {
      if (e?.name === 'AbortError') {
        addErrorNote(state, '已停止本次执行。', 'stopped');
      } else {
        const raw = String(e?.message || e);
        addErrorNote(state, `⚠️ ${humanizeError(raw)}`);
      }
      return { ok: false, msg: e?.message || String(e) };
    } finally {
      state.streaming = false;
      for (const m of state.messages) m.streaming = false;
      aborts.delete(tabId);
      // ★ P3-6：任务收尾**一律**解锁（成功 / 失败 / 中止都走这里）。
      //   漏解锁的后果是这一页在**下一次**任务里还被继续钉着 —— 而那时用户指的可能是别的一页。
      if (state.pinnedTabId) { unpinTarget(convId); state.pinnedTabId = ''; }
      // 自建会话：收尾对齐服务端真相（共用主会话时**不拉**，否则整个任务会倒进面板）
      if (own) await refreshFromServer(state);
    }
  }

  // ── P3-5「历史」（2026-10-16，用户拍板"落库可查可删可总结成 skill"）──────────────
  //
  // 口径：页面对话**落库**（建会话时就带来源标记），但**不主动挤进主会话列表的日常视野** ——
  // 它由浏览器面板的「历史」入口管理（列表 / 打开续聊 / 删除三件事）。

  /**
   * 拉本用户的全部页面对话（按来源查，**与当前所在模式无关**）。
   * 失败不抛：返回空列表 + warning，由 UI 如实提示 —— "历史是空的"和"读不到历史"必须能分清。
   */
  async function listSessions(): Promise<{ rows: PageChatSession[]; warning: string }> {
    const q = new URLSearchParams({ source: CONV_SOURCE_BROWSER_PAGE, scope: 'active' });
    const r: any = await api.get(`/conversations?${q.toString()}`);
    if (r && 'error' in r) return { rows: [], warning: `历史读取失败：${r.error}` };
    return { rows: toSessions(r?.data), warning: '' };
  }

  /**
   * 把某个 tab 切到一条历史会话：清掉本 tab 原有消息 → 绑定会话 → 从服务端读回消息。
   * ★ 只读回消息、**不自动重放任务**：要接着聊就正常发消息（走同一条 send 通道）。
   * ★ ownConversation=true：它确实是"页面对话"自己的会话，收尾可以按服务端真相对齐。
   */
  async function openSession(tabId: string, session: PageChatSession): Promise<PageChatSendResult> {
    const state = stateOf(tabId);
    if (state.streaming) return { ok: false, msg: '这一页正在执行，先停止或等它结束' };
    resetChatState(state);            // 两条会话的消息绝不能混在同一个面板里
    state.conversationId = session.id;
    state.ownConversation = true;
    const ok = await refreshFromServer(state);
    if (!ok) {
      addErrorNote(state, '已切到这条历史会话，但消息没读上来（网络问题或该会话已被删），可以直接继续发言。');
      return { ok: false, msg: '' };
    }
    if (!state.messages.length) note(tabId, '这条历史会话没有留下消息。');
    return { ok: true };
  }

  /**
   * 删一条页面对话：服务端**软删进回收站**（可恢复），不是真删。
   * ★ 删完必须把正在用它的 tab 解绑：否则下一次发言会打到一条已在回收站里的会话
   *   （服务端按 409/404 拒绝，表现是"点了发送没反应、只说会话不存在"）。
   */
  async function deleteSession(id: string): Promise<{ ok: true } | { ok: false; msg: string }> {
    const r: any = await api.delete(`/conversations/${encodeURIComponent(id)}`);
    if (r && 'error' in r) return { ok: false, msg: String(r.error) };
    for (const s of Object.values(states.value)) {
      if (s.conversationId === id) { s.conversationId = ''; s.ownConversation = false; }
    }
    return { ok: true };
  }

  return {
    states, stateOf, hasChat, isStreaming, dropTab, dropAll, clearTab, newConversation, stop, stopTabs, note, send,
    ensureOwnConversation,
    dockOpenRequest, requestDockOpen,
    modelOverride, setModelOverride,
    listSessions, openSession, deleteSession,
  };
});
