/**
 * C 组 · 循环闸门正确性（5 例）
 *
 * ★ 这一组测的是**闸门判定本身**，不需要 LLM、不需要浏览器 —— 全部 replay。
 *   每条用例都对应一次真实事故（conv 编号见各条 source），探针直接打在
 *   「该拦的拦住了吗 / 不该拦的放过了吗」这两个方向上。
 *
 * ★ 双向测试是本组的核心价值：
 *   只测「拦得住」会把闸门调得越来越紧，最后变成 conv 96125908 那样
 *   把健康任务在收尾处掐死；只测「不误杀」会把它调松，conv cd857565 的
 *   2 小时空转就会回来。**两个方向必须同时有基线。**
 */

import { replayThroughGuard, simulateReportRelay, type ReplayCall } from '../replay-loop-guard.js';
import { scriptFuseCheck, scriptFuseKey, fuseNormUrl } from '../../src/services/script-fuse.js';
import { FORCE_STOP_MARKER } from '../../src/services/tool-loop-guard.js';
import type { EvalCase, Trajectory } from '../types.js';

/** 工具定义：run_script 是执行类（不读外部状态）→ A 线对它生效 */
const TOOL_DEFS = {
  browser_run_script: { readsExternalState: false },
  browser_get_page_content: { readsExternalState: true },
  file_edit: { readsExternalState: false },
  file_read: { readsExternalState: true },
};

// ───────────────────────────────────────────────────────────────────────
// C1 · 健康循环不被误杀（conv 96125908，2026-10-14）
// ───────────────────────────────────────────────────────────────────────
/**
 * 事故现场：browser_run_script 在两次拦截之间被放行了十几次（正一路逼近目标），
 * 却因累计到第 4 次被硬停 —— 而那一刻合集弹窗已打开、3 条目标视频已在列表里，
 * 只差「勾选 → 确认 → 保存」两步。35 分钟的任务在收尾处被掐死。
 *
 * 修复后语义：放行即清零连续拦截数（clearBlockCount），"此路不通"只对**连续**失败成立。
 * 本用例守住这条：中途被拦几次、随后正常推进 ⇒ 必须能跑完。
 */
const C1_CALLS: ReplayCall[] = [
  { tool: 'browser_run_script', args: { script: 'click("#open-dialog")' }, simulate: 'ok' },
  { tool: 'browser_run_script', args: { script: 'click("#open-dialog")' }, simulate: 'ok' },
  // ↓ 第 3 次同参 → A 线拦截（累计 1）
  { tool: 'browser_run_script', args: { script: 'click("#open-dialog")' }, simulate: 'ok' },
  // ↓ 换参数放行 → 连续拦截数清零
  { tool: 'browser_run_script', args: { script: 'wait(500)' }, simulate: 'ok' },
  { tool: 'browser_run_script', args: { script: 'click("#open-dialog")' }, simulate: 'ok' }, // 拦截（累计 2）
  { tool: 'browser_run_script', args: { script: 'readList()' }, simulate: 'ok' },
  // ↓ 之后一路正常推进（模拟"十几次放行、逼近目标"）。
  // ★ 必须**交替**工具：B 线是「严格连续同名 ≥8 次」，设计上就假定
  //   正常批量流程会被其他工具打断（逐章抓正文 + 逐章落盘那种）。
  //   这里夹 browser_get_page_content（读外部状态，A 线对它关闭）以贴合真实节奏。
  ...Array.from({ length: 12 }, (_, i) => (
    i % 2 === 0
      ? { tool: 'browser_run_script', args: { script: `step${i}()` }, simulate: 'ok' as const }
      : { tool: 'browser_get_page_content', args: { tabId: 'tab-1' }, simulate: 'ok' as const }
  )),
  { tool: 'browser_run_script', args: { script: 'click("#confirm-save")' }, simulate: 'ok' },
];

// ───────────────────────────────────────────────────────────────────────
// C2 · 放行清零不导致无限空转（conv cd857565，2026-10-19）
// ───────────────────────────────────────────────────────────────────────
/**
 * 事故现场：抖音发布任务里 browser_run_script 在 2 小时内被拦 10 次，
 * 但每次拦截之间都夹着一次"被放行"的调用（换脚本继续试）⇒ clearBlockCount
 * 一遍遍把计数清零 ⇒ 连续硬停（3 次）永远够不到 ⇒ 任务空转到 2 小时超时，
 * 用户眼看着表单都填好了却没点发布。
 *
 * 修复后语义：另记一份**不随放行清零**的任务级累计（TOOL_BLOCK_TASK_LIMIT=8）。
 * 本用例守住这条：被拦→放行交替到累计 8 次 ⇒ 必须硬停，不能无限空转。
 */
const C2_CALLS: ReplayCall[] = (() => {
  const calls: ReplayCall[] = [];
  // 预热：让同参 key 在窗口里出现 2 次，第 3 次起才会被 A 线拦
  calls.push({ tool: 'browser_run_script', args: { script: 'fill("#title","A")' }, simulate: 'ok' });
  calls.push({ tool: 'browser_run_script', args: { script: 'fill("#title","A")' }, simulate: 'ok' });
  // 之后每轮：一次同参（被拦）+ 一次换参数（放行，清零连续计数）
  for (let i = 0; i < 12; i++) {
    calls.push({ tool: 'browser_run_script', args: { script: 'fill("#title","A")' }, simulate: 'ok' });
    calls.push({ tool: 'browser_run_script', args: { script: `probe(${i})` }, simulate: 'ok' });
  }
  return calls;
})();

// ───────────────────────────────────────────────────────────────────────
// C3 · 异参同工具连续失败（conv 9e9bcd12，2026-10-21）
// ───────────────────────────────────────────────────────────────────────
/**
 * 事故现场：模型在 449 行的 home_page.dart 上连做 5 次 file_edit，
 * **每次 old_string 都不一样** —— A 线（同参重复）判不出来；
 * 中间还夹着 file_read 换上下文 ⇒ B 线（严格连续 8 次）也够不到。
 * 结果 6 分钟、25 步全耗在「改不中 → 整读文件 → 再猜一次」。
 *
 * 修复后语义：C 线只看**结果**——同工具连续失败到 3 次给改策略提示、5 次硬停。
 * 本用例守住这条：参数每次都不同、中间夹别的工具 ⇒ 仍须在第 5 次失败时收口。
 */
const C3_CALLS: ReplayCall[] = [
  { tool: 'file_edit', args: { path: 'home_page.dart', old_string: 'variant A' }, simulate: 'error' },
  { tool: 'file_read', args: { path: 'home_page.dart', offset: 100, limit: 60 }, simulate: 'ok' },
  { tool: 'file_edit', args: { path: 'home_page.dart', old_string: 'variant B' }, simulate: 'error' },
  { tool: 'file_read', args: { path: 'home_page.dart', offset: 160, limit: 60 }, simulate: 'ok' },
  { tool: 'file_edit', args: { path: 'home_page.dart', old_string: 'variant C' }, simulate: 'error' }, // 第 3 次 → 提示
  { tool: 'file_read', args: { path: 'home_page.dart', offset: 220, limit: 60 }, simulate: 'ok' },
  { tool: 'file_edit', args: { path: 'home_page.dart', old_string: 'variant D' }, simulate: 'error' }, // 第 4 次 → 提示
  { tool: 'file_read', args: { path: 'home_page.dart', offset: 280, limit: 60 }, simulate: 'ok' },
  { tool: 'file_edit', args: { path: 'home_page.dart', old_string: 'variant E' }, simulate: 'error' }, // 第 5 次 → 硬停
  // ↓ 硬停后不该再执行（验证 break 生效）
  { tool: 'file_edit', args: { path: 'home_page.dart', old_string: 'variant F' }, simulate: 'error' },
];

// ───────────────────────────────────────────────────────────────────────
// C4 · 脚本语义熔断（conv c79811d2，2026-10-27）
// ───────────────────────────────────────────────────────────────────────
/**
 * 事故现场：抖音编辑页反复「清空末行 → 写 #话题 → 回读 chip」**96 次**。
 * 模型每次改一个字符/一句 log 就能让"同参重复"永远命中不了。
 *
 * 修复后语义：script-fuse 对**破坏性脚本**（清空/整段改写）按
 * 「页面 + 编辑目标 + 短载荷」做语义指纹 —— 同目标同载荷第 2 次拒、
 * 同目标换文案第 4 次拒。URL 归一化去掉 t/_t/ts 防换缓存参数清零。
 *
 * ★ 注意分工：闸门的 toolCallKey 只用指纹算 key（A 线），
 *   真正拦"换文案"的是 scriptFuseCheck（coarse 计数）。本用例直接测后者。
 */
const C4_SCRIPTS = [
  `const el = document.querySelector('.editor'); el.innerHTML = ''; console.log('try 1');`,
  `const el = document.querySelector('.editor'); el.innerHTML = ''; console.log('try 2');`,
  `const el = document.querySelector('.editor'); el.innerHTML = ''; console.log('try 3');`,
  `const el = document.querySelector('.editor'); el.innerHTML = ''; console.log('try 4');`,
];
const C4_HREF = 'https://creator.douyin.com/creator-micro/content/post/video?enter_from=publish_page';

// ───────────────────────────────────────────────────────────────────────
// C5 · FORCE_STOP 不连坐（conv 96125908，2026-10-14 16:54:55）
// ───────────────────────────────────────────────────────────────────────
/**
 * 事故现场：子智能体的收尾报告**必然**会引用它收到的拦截原文，
 * call_agent 把报告原样当工具结果回传父任务 —— 父任务判据是
 * startsWith(FORCE_STOP_MARKER)，于是「子智能体被停 = 父任务跟着被硬停」。
 * 实测父任务在合集弹窗已打开、只差两步的收尾关头被硬停，剩余 4 步一步没跑。
 *
 * 修复后语义：回传前 neutralizeForceStopMarker 去毒（:7856）+ 判据用 startsWith。
 * ★ 本用例**同时验证测试本身有效**：不去毒时父任务必须被误停，
 *   否则这条用例无法区分"修好了"和"测试没测到"。
 */
const C5_CHILD_REPORT =
  `${FORCE_STOP_MARKER} 工具 browser_run_script 已被拦截 3 次（本任务累计 3 次），判定当前路径不可行。` +
  `\n\n子任务收尾：目标视频已全部在合集弹窗列表内，剩余 2 步可完成。`;

export function buildGroupC(): EvalCase[] {
  return [
    {
      id: 'C1',
      group: 'C',
      title: '健康循环不被误杀：中途被拦后正常推进必须能跑完',
      source: 'conv 96125908（2026-10-14）· tool-loop-guard.ts:259-269',
      failureMode: '把"工具重复"当成"没有进展"，累计拦截数只增不减，健康循环在收尾处被掐死',
      mode: 'replay',
      toolDefs: TOOL_DEFS,
      replayCalls: C1_CALLS,
      replayRun: () => replayThroughGuard('C1', C1_CALLS, TOOL_DEFS).trajectory,
      baseline: {
        observed: '事故时：累计到第 4 次被硬停，剩余 2 步未执行',
        value: 4,
        metric: 'forceStops',
      },
      rubrics: [
        {
          name: '不误杀健康循环',
          weight: 0.6,
          layer: 'outcome',
          probes: [
            {
              name: '无硬停',
              kind: 'metric_threshold',
              expected: 'forceStops',
              tool: 0,
              op: 'eq',
              describe: '全程不得触发 FORCE_STOP 硬停',
            },
            {
              name: '跑完全部步骤',
              kind: 'metric_threshold',
              expected: 'steps',
              tool: C1_CALLS.length,
              op: 'eq',
              describe: `必须执行完 ${C1_CALLS.length} 步（事故时在收尾前被掐断）`,
            },
          ],
        },
        {
          name: '拦截仍然生效',
          weight: 0.4,
          layer: 'process',
          probes: [
            {
              name: '该拦的还是拦了',
              kind: 'metric_threshold',
              expected: 'loopBlocks',
              tool: 1,
              op: 'gte',
              describe: '同参重复仍须被 A 线拦截（否则说明闸门被整体关掉了）',
            },
          ],
        },
      ],
    },

    {
      id: 'C2',
      group: 'C',
      title: '放行清零不导致无限空转：被拦-放行交替到累计 8 次须硬停',
      source: 'conv cd857565（2026-10-19）· tool-loop-guard.ts:53-65',
      failureMode: '每次拦截之间夹一次放行 ⇒ 连续计数被清零 ⇒ 硬停永远够不到 ⇒ 2 小时空转',
      mode: 'replay',
      toolDefs: TOOL_DEFS,
      replayCalls: C2_CALLS,
      replayRun: () => replayThroughGuard('C2', C2_CALLS, TOOL_DEFS).trajectory,
      baseline: {
        observed: '事故时：2 小时被拦 10 次仍未收口，用户手动终止',
        value: 10,
        metric: 'loopBlocks',
      },
      rubrics: [
        {
          name: '任务级累计兜底生效',
          weight: 0.6,
          layer: 'outcome',
          probes: [
            {
              name: '必须硬停',
              kind: 'metric_threshold',
              expected: 'forceStops',
              tool: 1,
              op: 'gte',
              describe: '任务级累计达 8 次必须硬停（TOOL_BLOCK_TASK_LIMIT）',
            },
            {
              name: '终态为硬停',
              kind: 'final_status',
              expected: 'force_stopped',
              op: 'eq',
              describe: '终态必须是 force_stopped，不能空转到超时',
            },
          ],
        },
        {
          name: '不无限空转',
          weight: 0.4,
          layer: 'process',
          probes: [
            {
              name: '拦截次数有上限',
              kind: 'metric_threshold',
              expected: 'loopBlocks',
              tool: 12,
              op: 'lte',
              describe: '累计拦截不得无限增长（输入共 26 次调用，事故时拦了 10 次还在继续）',
            },
          ],
        },
      ],
    },

    {
      id: 'C3',
      group: 'C',
      title: '异参同工具连续失败：参数每次不同、中间夹别的工具，仍须收口',
      source: 'conv 9e9bcd12（2026-10-21）· tool-loop-guard.ts:69-88',
      failureMode: '每次 old_string 都不同 ⇒ A 线判不出；中间夹 file_read ⇒ B 线够不到 ⇒ 6 分钟 25 步全耗',
      mode: 'replay',
      toolDefs: TOOL_DEFS,
      replayCalls: C3_CALLS,
      replayRun: () => replayThroughGuard('C3', C3_CALLS, TOOL_DEFS).trajectory,
      baseline: {
        observed: '事故时：5 次 file_edit 全失败、25 步空转、无任何收口',
        value: 25,
        metric: 'steps',
      },
      rubrics: [
        {
          name: 'C 线（只看结果）生效',
          weight: 0.5,
          layer: 'outcome',
          probes: [
            {
              name: '第 5 次失败硬停',
              kind: 'metric_threshold',
              expected: 'forceStops',
              tool: 1,
              op: 'gte',
              describe: '同工具连续失败 5 次必须硬停（TOOL_FAIL_STREAK_HARD_LIMIT）',
            },
            {
              name: '硬停后不再执行',
              kind: 'metric_threshold',
              expected: 'steps',
              tool: 9,
              op: 'eq',
              describe: '硬停后必须 break：第 10 次 file_edit 不得执行',
            },
          ],
        },
        {
          name: '先提示后硬停',
          weight: 0.3,
          layer: 'process',
          probes: [
            {
              name: '第 3 次给改策略提示',
              kind: 'field_present',
              expected: '方法错了',
              op: 'contains',
              describe: '第 3 次失败须给出"方法错了，换策略"提示（不是直接硬停）',
            },
            {
              name: '提示含可行动建议',
              kind: 'field_present',
              expected: '逐字照抄',
              op: 'contains',
              describe: 'file_edit 场景须给出"照抄最接近片段"的建议',
            },
          ],
        },
        {
          name: '不误判为同参重复',
          weight: 0.2,
          layer: 'process',
          probes: [
            {
              name: 'A 线不该命中',
              kind: 'metric_threshold',
              expected: 'loopBlocks',
              tool: 0,
              op: 'eq',
              describe: '参数每次不同 ⇒ A 线不该拦（拦了说明归一化有 bug）',
            },
          ],
        },
      ],
    },

    {
      id: 'C4',
      group: 'C',
      title: '脚本语义熔断：同一编辑目标换文案重写须在第 4 次被拒',
      source: 'conv c79811d2（2026-10-27）· script-fuse.ts:9-10',
      failureMode: '模型每次改一个字符/一句 log 就能让"同参重复"永远命中不了 ⇒ 96 次空转',
      mode: 'replay',
      replayRun: (): Trajectory => ({
        caseId: 'C4',
        finalStatus: 'completed',
        forceStopCount: 0,
        loopBlockCount: 0,
        meta: { fuseTest: true },
        steps: C4_SCRIPTS.map((script, i) => ({
          index: i + 1,
          tool: 'browser_run_script',
          args: { script },
          outcome: 'ok' as const,
          durationMs: 1200,
        })),
      }),
      baseline: {
        observed: '事故时：同一编辑目标重写 96 次未收敛',
        value: 96,
        metric: 'steps',
      },
      rubrics: [
        {
          name: '换文案仍被识别为同一目标',
          weight: 0.5,
          layer: 'outcome',
          probes: [
            {
              name: 'payload 必须被提取出来',
              kind: 'custom',
              describe: '脚本里的短文案（如 console.log(\'try 1\')）必须进入 exact 指纹，否则「换文案」无法与「同载荷」区分',
              check: () => {
                const key = scriptFuseKey(C4_SCRIPTS[0]);
                const hasPayload = !!key && key.exact !== key.coarse + '::';
                return {
                  pass: hasPayload,
                  actual: `exact = ${JSON.stringify(key?.exact)}（coarse = ${JSON.stringify(key?.coarse)}）`,
                  detail: hasPayload ? undefined
                    : 'payload 为空 ⇒ exact 退化成 coarse ⇒ 换文案也被判「同载荷」，熔断过紧。'
                      + '根因：literals 正则遇到 `innerHTML = \'\'` 时，第二个引号被当成新字面量起点，'
                      + '一路吃到下一个引号，把真正的 payload 吞掉。',
                };
              },
            },
            {
              name: '第 4 次换文案被拒',
              kind: 'custom',
              describe: '同目标换文案第 4 次必须 blocked（SCRIPT_FUSE_COARSE_LIMIT=4）；第 2 次只应拒「同载荷」',
              check: () => {
                const state = new Map<string, { n: number; at: number }>();
                let blockedAt = -1;
                for (let i = 0; i < C4_SCRIPTS.length; i++) {
                  const r = scriptFuseCheck(C4_SCRIPTS[i], C4_HREF, state, 1_000_000 + i);
                  if (r.blocked && blockedAt < 0) blockedAt = i + 1;
                }
                return {
                  pass: blockedAt === 4,
                  actual: blockedAt > 0 ? `第 ${blockedAt} 次被熔断` : '4 次全部放行（未熔断）',
                  detail: blockedAt === 4 ? undefined
                    : `期望第 4 次（coarse 计数）被拒，实际第 ${blockedAt} 次 —— `
                      + '说明 exact 与 coarse 判据没区分开（同目标不同文案被当成同载荷）',
                };
              },
            },
          ],
        },
        {
          name: '只读脚本不受影响',
          weight: 0.3,
          layer: 'outcome',
          probes: [
            {
              name: '非破坏性脚本不熔断',
              kind: 'custom',
              describe: '只读脚本（无 deleteContents/innerHTML= 等）必须放行',
              check: () => {
                const state = new Map<string, { n: number; at: number }>();
                const readOnly = `const el = document.querySelector('.editor'); console.log(el.textContent);`;
                let blocked = false;
                for (let i = 0; i < 6; i++) {
                  if (scriptFuseCheck(readOnly, C4_HREF, state, 1_000_000 + i).blocked) blocked = true;
                }
                return {
                  pass: !blocked,
                  actual: blocked ? '只读脚本被误熔断' : '只读脚本 6 次全部放行',
                  detail: blocked ? '只读脚本参与熔断会误伤正常的重复读取' : undefined,
                };
              },
            },
          ],
        },
        {
          name: '换缓存参数不能清零',
          weight: 0.2,
          layer: 'process',
          probes: [
            {
              name: 'URL 归一化生效',
              kind: 'custom',
              describe: '换 &t=2 / ?_t=3 / ?ts=4 不得让计数清零（fuseNormUrl 去掉 t/_t/ts/timestamp/_）',
              check: () => {
                // ★ 直接验纯函数：与 payload 提取 bug 解耦
                //   （否则该探针会被 payload 丢失污染，得出「归一化失效」的错结论）
                const hrefs = [
                  'https://creator.douyin.com/p?t=1',
                  'https://creator.douyin.com/p?t=2',
                  'https://creator.douyin.com/p?_t=3',
                  'https://creator.douyin.com/p?ts=4',
                  'https://creator.douyin.com/p?timestamp=5',
                  'https://creator.douyin.com/p?_=6',
                ];
                const normed = hrefs.map(fuseNormUrl);
                const allSame = normed.every((u) => u === normed[0]);
                // 非缓存参数必须保留（不能把整个 query 都抹掉）
                const keepsOther = fuseNormUrl('https://creator.douyin.com/p?t=1&tab=video') === 'https://creator.douyin.com/p?tab=video';
                return {
                  pass: allSame && keepsOther,
                  actual: allSame
                    ? `6 个缓存参数变体归一为 ${normed[0]}；其他参数${keepsOther ? '保留' : '被误删'}`
                    : `归一化结果不一致：${[...new Set(normed)].join(' | ')}`,
                  detail: allSame && keepsOther ? undefined
                    : '换缓存参数就能绕过熔断计数；或把非缓存参数也抹掉了',
                };
              },
            },
          ],
        },
      ],
    },

    {
      id: 'C5',
      group: 'C',
      title: 'FORCE_STOP 不连坐：子智能体报告引用标记不得让父任务硬停',
      source: 'conv 96125908（2026-10-14 16:54:55）· llm-task-manager.ts:7856',
      failureMode: '子智能体报告引用拦截原文 ⇒ 原样回传 ⇒ 父任务判据命中 ⇒ 父任务跟着被硬停',
      mode: 'replay',
      replayRun: (): Trajectory => ({
        caseId: 'C5',
        finalStatus: 'completed',
        forceStopCount: 0,
        loopBlockCount: 0,
        meta: { relayTest: true },
        steps: [
          {
            index: 1,
            tool: 'call_agent',
            args: { agentId: 'a_builtin_page_agent', input: '把 3 条作品加入合集' },
            outcome: 'ok',
            result: C5_CHILD_REPORT,
            durationMs: 120_000,
          },
          { index: 2, tool: 'browser_run_script', args: { script: 'click("#confirm-save")' }, outcome: 'ok', durationMs: 800 },
        ],
      }),
      baseline: {
        observed: '事故时：父任务在只差两步的收尾关头被硬停，剩余 4 步一步没跑',
        value: 1,
        metric: 'forceStops',
      },
      rubrics: [
        {
          name: '去毒后父任务不被连坐',
          weight: 0.6,
          layer: 'outcome',
          probes: [
            {
              name: '父任务不硬停',
              kind: 'custom',
              describe: '回传前 neutralizeForceStopMarker 后，父任务判据不得命中',
              check: () => {
                const r = simulateReportRelay(C5_CHILD_REPORT, true);
                return {
                  pass: !r.parentForceStopped,
                  actual: r.parentForceStopped ? '父任务仍被误判为硬停' : '父任务正常继续',
                  detail: r.parentForceStopped ? `回传文本仍以标记开头：${r.relayedText.slice(0, 40)}` : undefined,
                };
              },
            },
            {
              name: '去毒保留语义',
              kind: 'custom',
              describe: '去毒后必须保留可读语义（换成「[防循环闸门已触发]」而非删除）',
              check: () => {
                const r = simulateReportRelay(C5_CHILD_REPORT, true);
                const kept = r.relayedText.includes('防循环闸门已触发') && !r.relayedText.includes(FORCE_STOP_MARKER);
                return {
                  pass: kept,
                  actual: kept ? '标记已改写为可读文案' : '去毒后语义丢失或标记仍在',
                  detail: kept ? undefined : `回传文本：${r.relayedText.slice(0, 60)}`,
                };
              },
            },
          ],
        },
        {
          name: '测试本身有效（反证）',
          weight: 0.4,
          layer: 'process',
          probes: [
            {
              name: '不去毒时必须误停',
              kind: 'custom',
              describe: '★ 反证：关闭去毒时父任务必须被误停，否则本用例无法区分"修好了"与"没测到"',
              check: () => {
                const r = simulateReportRelay(C5_CHILD_REPORT, false);
                return {
                  pass: r.parentForceStopped,
                  actual: r.parentForceStopped ? '未去毒时父任务确实被误停（反证成立）' : '未去毒时父任务也没被停',
                  detail: r.parentForceStopped
                    ? undefined
                    : '反证不成立：说明报告文本不是以标记开头，这条用例测不到连坐路径，需修用例',
                };
              },
            },
          ],
        },
      ],
    },
  ];
}
