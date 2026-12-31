/**
 * 输入区发送可用性 + 消息渲染性能守门测试（2026-10-10，用户实报修复）。
 *
 * 三条实报症状：
 *   ①「追加任务时发送按钮是禁用状态」→ 按钮 disabled 误把重入锁 `sending` 当成了"禁止发送"。
 *   ②「发送按钮应该只有内容全空才禁用」→ 三处判据（按钮 / canSubmit / canSend）漂移。
 *   ③「pageAgent 一跑整个页面卡」→ 两处性能洞：renderMarkdown 无缓存 + browserSteps 无上限。
 *
 * 本测试全部走**源码静态断言**（ui 包依赖重，且本机 vitest 未装全，不宜整体挂载）。
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const INPUT = readFileSync(resolve(__dirname, '../../components/chat/ChatInputArea.vue'), 'utf8');
const CHAT = readFileSync(resolve(__dirname, 'useChat.ts'), 'utf8');
const STORE = readFileSync(resolve(__dirname, '../../stores/chat.ts'), 'utf8');

describe('发送按钮禁用条件（症状①②）', () => {
  it('★ 按钮 disabled 只看 canSubmit —— 不得再挂 sending / streaming', () => {
    // 取发送按钮那一行
    const m = INPUT.match(/<el-button[^>]*class="send-btn"[^>]*\/>/);
    expect(m, '★ 找不到发送按钮').not.toBeNull();
    const btn = m![0];
    // ★ 2026-12-11 放宽：判据从「逐字等于 !canSubmit」改成「以 !canSubmit 开头 + 只允许再挂
    //   computerControlPaused」。后者是 computer-use 的"AI 已暂停、等用户交还控制"闸门
    //   （见 ChatInputArea 的 .computer-input-pause 提示行），与本测试要钉的
    //   「重入锁 sending / 运行态 streaming 不许禁发送」是两回事 —— 追加消息在运行中
    //   本就该能发（进队列），而暂停交还前发送是无意义的。
    expect(btn, '★ 发送按钮的 disabled 不再以 canSubmit 为基础').toMatch(/:disabled="!canSubmit/);
    expect(btn, '★ 发送按钮把 sending 挂进 disabled（任务跑着/建会话窗口期点不动）').not.toMatch(/sending/);
    expect(btn, '★ 发送按钮把 streaming 挂进 disabled（运行中无法追加消息）').not.toMatch(/streaming/);
    expect(btn, '★ 发送按钮内联了 canSubmit 之外的其它内容判据').not.toMatch(/uploadedFiles|quotedUrls|input\.trim/);
    expect(btn, '★ 发送按钮仍内联旧的四段式 disabled 表达式').not.toMatch(/:disabled="sending \|\|/);
    expect(btn, '★ 发送按钮未复用 canSubmit').not.toMatch(/uploadedFiles\.length === 0 && quotedUrls\.length === 0/);
  });

  it('★ canSubmit 判据 = 有内容（文字/文件/引用任一）且选了模型', () => {
    const i = INPUT.indexOf('const canSubmit = computed');
    expect(i, '★ 找不到 canSubmit').toBeGreaterThan(-1);
    const body = INPUT.slice(i, i + 700);
    expect(body).toMatch(/input\.value\.trim\(\)/);
    expect(body).toMatch(/uploadedFiles\.value\.length\s*>\s*0/);
    // 引用（一次性 + 固定合并视图，含网页引用）也算内容
    expect(body).toMatch(/selectedWorkFiles\.value\.length\s*>\s*0/);
    expect(body).toMatch(/allQuotedUrls\.value\.length\s*>\s*0/);
    expect(body).toMatch(/!!selectedModelId\.value/);
    // 不得含 sending / streaming 语义
    expect(body, '★ canSubmit 混入了 sending').not.toMatch(/\bsending\b/);
    expect(body, '★ canSubmit 混入了 streaming').not.toMatch(/streaming/);
  });

  it('★ canSend（useChat 侧）与 canSubmit 同口径 —— 不得再用 !isConvStreaming 拦发送', () => {
    const i = CHAT.indexOf('const canSend = computed');
    expect(i, '★ 找不到 canSend').toBeGreaterThan(-1);
    // ★ computed 体可能跨多行（引用 / 固定引用也算「有内容」），取一段窗口
    const body = CHAT.slice(i, i + 400);
    expect(body, '★ canSend 仍在用 !isConvStreaming 拦发送（与"追加队列"设计冲突）')
      .not.toMatch(/isConvStreaming/);
    expect(body).toMatch(/input\.value\.trim\(\)/);
    expect(body).toMatch(/!!selectedModelId\.value/);
    // 只挂了引用没打字时也要能发：一次性引用与固定引用都算内容
    expect(body).toMatch(/selectedFilePaths\.value\.size/);
    expect(body).toMatch(/pinnedFilePaths\.value\.size/);
  });

  it('行为语义：入队分支自身无 await（点追加即入队，不被网络/落盘拖住）', () => {
    // ★ 2026-10-11 入队判断已上移到 send() 入口（重入锁之前）—— 原因见 send-reentry-lock.test.ts。
    const i = CHAT.indexOf('if (runningConvEarly && store.isConvStreaming(runningConvEarly)) {');
    expect(i, '★ 找不到追加队列分支').toBeGreaterThan(-1);
    const body = CHAT.slice(i, i + 700);
    expect(body, '★ 追加分支里找不到 enqueueMessage').toMatch(/store\.enqueueMessage\(/);
    // 该分支必须**同步**入队后 return —— 中间不得插入 await
    const seg = body.slice(0, body.indexOf('return;'));
    expect(seg, '★ 追加分支内出现 await —— 点"发送"后要先等网络/落盘才入队').not.toMatch(/\bawait\b/);
  });

  describe('★ 追加消息支持附件（2026-12-31 用户实报「暂不支持附件？」）', () => {
    it('入队分支零 await 地把附件随条目挂进队列（files 第三参），不再拒发', () => {
      const i = CHAT.indexOf('if (runningConvEarly && store.isConvStreaming(runningConvEarly)) {');
      const body = CHAT.slice(i, i + 900);
      expect(body, '★ 追加分支未把附件挂进队列条目').toMatch(/enqueueMessage\(runningConvEarly, [^)]*queuedFiles/);
      expect(body, '★ 旧「暂不支持附件」的拒发分支还在').not.toContain('暂不支持附件');
      expect(body, '★ 追加分支里附件还没清（会重复发）').toMatch(/uploadedFiles\.value = \[\]/);
    });

    it('队列条目带 files 字段；排空/立即发送时走 persistUploadedFiles 统一落盘', () => {
      expect(STORE, '★ QueuedMessage 缺 files 字段').toMatch(/files\?:\s*Array<\{\s*name/);
      expect(STORE, '★ enqueueMessage 未接收 files').toMatch(/function enqueueMessage\(\s*[^)]*files\?/);
      // 排空路径：任务已结束才落盘，不违反入队零 await 约束
      const f = CHAT.indexOf('async function flushQueuedAfterTask');
      const body = CHAT.slice(f, CHAT.indexOf('sendMessage(text', f));
      expect(body, '★ 排空时没有持久化附件').toMatch(/persistUploadedFiles\(convId, pendingFiles\)/);
      // 立即发送路径：注入前先落盘，失败中止
      const n = CHAT.indexOf('async function sendQueuedNow');
      const nbody = CHAT.slice(n, CHAT.indexOf('store.injectQueuedMessage', n));
      expect(nbody, '★ 立即发送没有先落盘附件').toMatch(/persistUploadedFiles\(convId, item\.files\)/);
    });
  });
});

describe('Markdown 渲染缓存（症状③ · 整页卡）', () => {
  it('★ renderMarkdown 命中缓存即返回，不再每次都 md.render', () => {
    const i = CHAT.indexOf('function renderMarkdown');
    expect(i, '★ 找不到 renderMarkdown').toBeGreaterThan(-1);
    // 常量声明在函数**之前** → 窗口往前取，覆盖声明段到函数体
    const start = Math.max(0, CHAT.lastIndexOf('const mdCache', i) - 400);
    const body = CHAT.slice(start, i + 900);
    expect(body, '★ 缺缓存 Map').toMatch(/const\s+mdCache\s*=\s*new Map/);
    expect(body, '★ 未先查缓存').toMatch(/mdCache\.get\(/);
    expect(body, '★ 未写回缓存').toMatch(/mdCache\.set\(/);
    expect(body, '★ 缺 LRU 上限').toMatch(/MD_CACHE_MAX/);
    // 必须仍有 md.render 兜底（缓存未命中时）
    expect(body).toMatch(/md\.render\(/);
  });
});

describe('browserSteps 容量上限（症状③ · 内存与重渲）', () => {
  it('★ 只经 pushBrowserStep 写入，且带容量与单条截断', () => {
    const i = STORE.indexOf('function pushBrowserStep');
    expect(i, '★ 找不到 pushBrowserStep').toBeGreaterThan(-1);
    const body = STORE.slice(i, i + 1600);
    expect(body, '★ 缺容量上限常量').toMatch(/BROWSER_STEPS_MAX/);
    expect(body, '★ 缺单条长度上限常量').toMatch(/BROWSER_STEP_RESULT_MAX/);
    expect(body, '★ 未做超限裁剪').toMatch(/splice\(0,/);
  });

  it('★ 所有 browser_* 步骤登记点都走 pushBrowserStep（无裸 push 散落）', () => {
    // 允许 helper 内部那一处裸 push
    const raw = (STORE.match(/browserSteps\.value\.push\(/g) || []).length;
    expect(raw, `★ 仍有 ${raw} 处裸 push（应为 1：helper 内部）`).toBe(1);
    const calls = (STORE.match(/pushBrowserStep\(/g) || []).length;
    // 1 处定义 + 8 处调用点
    expect(calls, '★ pushBrowserStep 调用点数量异常（应 >= 8 + 定义 1）').toBeGreaterThanOrEqual(9);
  });
});
