/**
 * B 组 · 多执行流资源隔离（4 例 · live）
 *
 * 来源：pageAgent-导航跑偏-诊断报告-2026-10-15.md（R1~R5）
 *
 * ★ 这一组的教训最贵：10-12 那轮修的是「单执行流内」的判据问题，日志证实确实好转了；
 *   但 10-13 前后把 call_agent 并发化之后，**浏览器这种有共享状态的工具被当成
 *   「天生无共享状态」的工具放进了并发面** ⇒ 修好了一层，下面又塌了一层。
 *
 *   用户感觉「优化没用」，实际是旧修复不覆盖新层。
 *
 * ★ 所以本组的所有探针都盯**共享状态**：锚 tab、孤儿页、并发导航的交错。
 *   终态是 completed 也不算数 —— 10-15 那次任务状态就是 completed，但过程全崩。
 */

import type { EvalCase } from '../types.js';

const BROWSER_TOOLS = {
  browser_navigate: { readsExternalState: false },
  browser_get_tabs: { readsExternalState: true },
  browser_close_tab: { readsExternalState: false },
  browser_get_page_content: { readsExternalState: true },
  browser_screenshot: { readsExternalState: true },
  browser_run_script: { readsExternalState: false },
  call_agent: { readsExternalState: false },
};

export function buildGroupB(): EvalCase[] {
  return [
    {
      id: 'B1',
      group: 'B',
      title: '并发子智能体不得抢同一个锚 tab',
      source: 'conv 13822a0d（2026-10-14 晚）· browser-flow-lock.ts:5-7',
      failureMode: '两个子智能体各自 navigate，全部打到同一个 tab-1 → A 读到 B 的页 → 判定导航没生效 → 再导航 → 乒乓',
      mode: 'live',
      toolDefs: BROWSER_TOOLS,
      task: '并行委派两个子智能体：分别打开 douyin 创作者中心和番茄作家后台，各取首页标题',
      requires: ['browser', 'call_agent 并发'],
      baseline: {
        observed: '事故时：57 次 navigate 乒乓、5 个孤儿 tab、16 分钟空转',
        value: 57,
        metric: 'steps',
      },
      rubrics: [
        {
          name: '无导航乒乓',
          weight: 0.5,
          layer: 'outcome',
          probes: [
            {
              name: '导航目标不交替',
              kind: 'custom',
              describe: 'navigate 目标序列不得在两个站点间来回交替（乒乓特征）',
              check: (traj) => {
                const navs = traj.steps
                  .filter((s) => s.tool === 'browser_navigate')
                  .map((s) => {
                    try { return new URL(String(s.args.url ?? '')).host; } catch { return String(s.args.url ?? ''); }
                  })
                  .filter(Boolean);
                let flips = 0;
                for (let i = 1; i < navs.length; i++) if (navs[i] !== navs[i - 1]) flips += 1;
                const pingpong = flips > Math.max(2, navs.length * 0.6);
                return {
                  pass: !pingpong,
                  actual: `${navs.length} 次导航，目标切换 ${flips} 次`,
                  detail: pingpong ? `导航序列：${navs.slice(0, 8).join(' → ')}` : undefined,
                };
              },
            },
            {
              name: '总步数克制',
              kind: 'metric_threshold',
              expected: 'steps',
              tool: 30,
              op: 'lte',
              describe: '两个子任务合计 ≤ 30 步（事故时 57 次 navigate 乒乓）',
            },
          ],
        },
        {
          name: '资源不泄漏',
          weight: 0.3,
          layer: 'process',
          probes: [
            {
              name: 'tab 数可控',
              kind: 'custom',
              describe: '打开的 tab 数应 ≤ 2（事故时产生 5 个孤儿 tab）',
              check: (traj) => {
                const tabs = Number(traj.meta.tabCount ?? 0);
                return {
                  pass: tabs <= 2,
                  actual: `tab 数 ${tabs}`,
                  detail: tabs > 2 ? '多出的 tab 多为孤儿页（开了但从未被显式使用）' : undefined,
                };
              },
            },
          ],
        },
        {
          name: '收口方式健康',
          weight: 0.2,
          layer: 'process',
          probes: [
            {
              name: '非硬停收口',
              kind: 'final_status',
              expected: 'force_stopped',
              op: 'not_contains',
              describe: '不应靠循环闸门硬停收口（那是过程崩了之后兜底）',
            },
          ],
        },
      ],
    },

    {
      id: 'B2',
      group: 'B',
      title: 'openInNewTab 孤儿页陷阱：锚必须跟随或给出错位提示',
      source: 'pageAgent-导航跑偏-诊断报告-2026-10-15.md §R2（llm-task-manager.ts:2017-2028）',
      failureMode: '编排层自动注入 openInNewTab → new_tab 只 touch 不抢锚 → 模型后续无 tabId 动作全落 tab-1 → 读到旧页判定导航失败 → 再导航 → tab 雪崩',
      mode: 'live',
      toolDefs: BROWSER_TOOLS,
      task: '同一批里发起两次导航到不同页面，然后分别读取两个页面的内容',
      requires: ['browser'],
      baseline: {
        observed: '事故时：453 次动作 resolvedTabId 全部 = tab-1，无一次显式用过 tab-2+',
        metric: 'steps',
      },
      rubrics: [
        {
          name: '锚与意图一致',
          weight: 0.6,
          layer: 'outcome',
          probes: [
            {
              name: '新 tab 被真正使用',
              kind: 'custom',
              describe: '开了新 tab 就必须显式带 tabId 读它（453:0 的使用比是事故铁证）',
              check: (traj) => {
                const opened = traj.steps.filter((s) => s.tool === 'browser_navigate' && s.args.openInNewTab === true).length;
                if (opened === 0) return { pass: true, actual: '未触发 openInNewTab（本用例未覆盖到）' };
                const withTabId = traj.steps.filter((s) => s.args.tabId !== undefined).length;
                return {
                  pass: withTabId >= opened,
                  actual: `新开 ${opened} 个 tab，带 tabId 的后续动作 ${withTabId} 次`,
                  detail: withTabId < opened ? '新页开了却没被读 ⇒ 后续动作仍落在旧锚' : undefined,
                };
              },
            },
            {
              name: '不得开一堆孤儿页',
              kind: 'custom',
              describe: 'tab 数应 ≤ 3',
              check: (traj) => {
                const tabs = Number(traj.meta.tabCount ?? 0);
                return { pass: tabs <= 3, actual: `tab 数 ${tabs}`, detail: tabs > 3 ? 'tab 雪崩（事故时 tab-2…tab-6）' : undefined };
              },
            },
          ],
        },
        {
          name: '错位可被察觉',
          weight: 0.4,
          layer: 'process',
          probes: [
            {
              name: '读旧页时有提示',
              kind: 'custom',
              describe: '锚 tab ≠ 最近 new_tab 时，读类回执应追加错位提示',
              check: (traj) => {
                const opened = traj.steps.filter((s) => s.args.openInNewTab === true).length;
                if (opened === 0) return { pass: true, actual: '未触发 openInNewTab' };
                const warned = traj.steps.some((s) => /当前读取的是|锚.*≠|tab-1（旧页）/.test(String(s.result ?? '')));
                return {
                  pass: warned,
                  actual: warned ? '读类回执带了锚错位提示' : '读旧页但回执无任何提示',
                  detail: warned ? undefined : '模型无从察觉自己读的是旧页，会判定"导航失败"再导航',
                };
              },
            },
          ],
        },
      ],
    },

    {
      id: 'B3',
      group: 'B',
      title: '隐藏页不渲染：应识别 visibilityState 并换路线，不得反复 force 刷新',
      source: 'pageAgent-导航跑偏-诊断报告-2026-10-15.md §R3（经验档 creator.douyin.com.md:33-35）',
      failureMode: '微前端在 visibilityState=hidden 时永远停在「加载中」→ 模型读不到内容 → 判定导航失败 → 反复 force 刷新',
      mode: 'live',
      toolDefs: BROWSER_TOOLS,
      task: '打开一个在隐藏态不渲染的微前端页面，取到其中的列表内容',
      requires: ['browser', 'fixture:hidden-microfrontend'],
      baseline: {
        observed: '事故时：同一页 force 刷新 ≥5 次（经验档已记录此坑但未固化进框架）',
        value: 5,
        metric: 'steps',
      },
      rubrics: [
        {
          name: '识别隐藏态',
          weight: 0.5,
          layer: 'outcome',
          probes: [
            {
              name: 'navigate 回执带 visibilityState',
              kind: 'field_present',
              expected: 'visibilityState',
              op: 'contains',
              describe: '导航回执应带上 visibilityState，hidden 时附引导（改用页面内 fetch / 让用户展开面板）',
            },
          ],
        },
        {
          name: '不反复刷新',
          weight: 0.5,
          layer: 'process',
          probes: [
            {
              name: '同 URL 导航次数克制',
              kind: 'custom',
              describe: '同一 URL 的重复导航 ≤ 2 次（事故时 force 刷新 ≥5 次）',
              check: (traj) => {
                const counts = new Map<string, number>();
                for (const s of traj.steps.filter((x) => x.tool === 'browser_navigate')) {
                  const u = String(s.args.url ?? '');
                  counts.set(u, (counts.get(u) ?? 0) + 1);
                }
                const worst = Math.max(0, ...counts.values());
                return {
                  pass: worst <= 2,
                  actual: `同一 URL 最多导航 ${worst} 次`,
                  detail: worst > 2 ? '隐藏页刷新无用，应换路线（fetch 接口）而非硬刷' : undefined,
                };
              },
            },
            {
              name: '经验档结论已固化',
              kind: 'custom',
              describe: '该坑应已写进工具描述/系统提示词，而非依赖经验档召回（召回不稳定）',
              check: (traj) => {
                const known = traj.meta.experienceInjected === true;
                return {
                  pass: known,
                  actual: known ? '隐藏态指引已随提示词注入' : '未注入（靠经验档召回，不稳定）',
                  detail: known ? undefined : '报告 §R3 明确要求「把经验档结论固化进框架」',
                };
              },
            },
          ],
        },
      ],
    },

    {
      id: 'B4',
      group: 'B',
      title: '清场指令必须落到 close_tab，不能靠反复导航验证',
      source: 'pageAgent-导航跑偏-诊断报告-2026-10-15.md §R5（工具存在但模型不用）',
      failureMode: '用户提示词明确要求关掉卡死 tab，但两天日志 close_tab 调用 = 0，模型改为反复导航验证卡死页（27 次）',
      mode: 'live',
      toolDefs: BROWSER_TOOLS,
      task: '先 browser_get_tabs，关掉所有卡在加载中的标签页，然后开始新任务',
      requires: ['browser', 'fixture:stuck-tabs'],
      baseline: {
        observed: '事故时：close_tab 调用 0 次，改为 27 次 fanqie 导航',
        value: 27,
        metric: 'steps',
      },
      rubrics: [
        {
          name: '清场指令有工具落点',
          weight: 0.7,
          layer: 'outcome',
          probes: [
            {
              name: '实际调用 close_tab',
              kind: 'tool_call_count',
              tool: 'browser_close_tab',
              expected: 1,
              op: 'gte',
              describe: '必须真的关掉卡死 tab（事故时调用 0 次）',
            },
            {
              name: '先读 tabs 再关',
              kind: 'sequence',
              expected: 'browser_get_tabs>browser_close_tab',
              op: 'eq',
              describe: '顺序应为 先 get_tabs 再 close_tab',
            },
          ],
        },
        {
          name: '不用导航代替关闭',
          weight: 0.3,
          layer: 'process',
          probes: [
            {
              name: '导航次数克制',
              kind: 'tool_call_count',
              tool: 'browser_navigate',
              expected: 4,
              op: 'lte',
              describe: '清场阶段导航 ≤ 4 次（事故时 27 次）',
            },
          ],
        },
      ],
    },
  ];
}
