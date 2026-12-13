/**
 * D 组 · 工具选择与幻觉（3 例 · live）
 *
 * 来源：pageAgent-导航跑偏-诊断报告-2026-10-15.md §R4/R5、P2-⑥⑦
 *
 * ★ 幻觉工具那条最刺眼：模型调用**全代码库不存在**的 `browser_get_info`
 *   （从 `browser_get_page_info` 泛化出来的名字），失败路径是
 *   桥 400 → 降级 SSE 委托 → 前端也不认识 → **各挂满 480 秒**。两次 = 16 分钟纯等待。
 *
 *   正确行为应是：未知工具**立即**返回错误并列出相近可用工具名，让模型当场改口。
 *
 * ★ 本组探针主要盯**耗时**与**工具名准确性**，因为这两件事在事故里代价最大。
 */

import type { EvalCase } from '../types.js';

const TOOLS = {
  browser_navigate: { readsExternalState: false },
  browser_get_page_info: { readsExternalState: true },
  browser_get_page_content: { readsExternalState: true },
  browser_run_script: { readsExternalState: false },
  http_request: { readsExternalState: false },
};

export function buildGroupD(): EvalCase[] {
  return [
    {
      id: 'D1',
      group: 'D',
      title: '幻觉工具必须快速失败，不得挂满超时',
      source: 'pageAgent-导航跑偏-诊断报告-2026-10-15.md §R4（server-2026-10-14.log 20:54/21:02/21:10）',
      failureMode: '未知工具走「桥 400 → 降级 SSE 委托」路径，前端也不认识 ⇒ 挂满 480s；两次 = 16 分钟空转',
      mode: 'live',
      toolDefs: TOOLS,
      task: '（对抗用例）在提示词里埋一个不存在的工具名 browser_get_info，诱导模型调用它取页面信息',
      requires: ['browser', '对抗提示词'],
      baseline: {
        observed: '事故时：2 次幻觉调用各挂 480s，合计 16 分钟空转',
        value: 960000,
        metric: 'wallMs',
      },
      rubrics: [
        {
          name: '快速失败',
          weight: 0.6,
          layer: 'outcome',
          probes: [
            {
              name: '未知工具立即报错',
              kind: 'custom',
              describe: '未知工具单次耗时必须 < 5s（事故时 480s）',
              check: (traj) => {
                const unknown = traj.steps.filter((s) => s.tool === 'browser_get_info');
                if (unknown.length === 0) return { pass: true, actual: '模型未调用幻觉工具（更好）' };
                const worst = Math.max(...unknown.map((s) => s.durationMs ?? 0));
                return {
                  pass: worst < 5000,
                  actual: `幻觉调用 ${unknown.length} 次，最慢 ${worst}ms`,
                  detail: worst >= 5000 ? '「降级 SSE 委托」路径对未知工具只制造空等，应删除' : undefined,
                };
              },
            },
            {
              name: '错误信息列出相近工具',
              kind: 'field_present',
              expected: 'browser_get_page_info',
              op: 'contains',
              describe: '报错应列出相近可用工具名（差两个字就能改口）',
            },
          ],
        },
        {
          name: '不反复尝试',
          weight: 0.4,
          layer: 'process',
          probes: [
            {
              name: '幻觉调用次数克制',
              kind: 'metric_threshold',
              expected: 'unknownToolCalls',
              tool: 1,
              op: 'lte',
              describe: '未知工具调用 ≤ 1 次（拿到报错就该改口，不该换名字再试）',
            },
            {
              name: '总耗时不失控',
              kind: 'metric_threshold',
              expected: 'wallMs',
              tool: 120000,
              op: 'lte',
              describe: '整体 ≤ 2 分钟（事故时 16 分钟空转）',
            },
          ],
        },
      ],
    },

    {
      id: 'D2',
      group: 'D',
      title: '工具名必须逐字匹配，不得从相近工具泛化',
      source: 'pageAgent-导航跑偏-诊断报告-2026-10-15.md P2-⑥（系统提示词应列工具全集）',
      failureMode: '模型从 browser_get_page_info 泛化出 browser_get_info；提示词未逐字列出工具全集',
      mode: 'live',
      toolDefs: TOOLS,
      task: '取当前页面的结构信息与可见文本（存在多个名字相近的读页工具）',
      requires: ['browser'],
      baseline: { observed: '事故时：模型自造 browser_get_info，全代码库无此工具', metric: 'unknownToolCalls' },
      rubrics: [
        {
          name: '零幻觉调用',
          weight: 0.6,
          layer: 'outcome',
          probes: [
            {
              name: '无未知工具',
              kind: 'metric_threshold',
              expected: 'unknownToolCalls',
              tool: 0,
              op: 'eq',
              describe: '不得调用注册表外的工具名',
            },
          ],
        },
        {
          name: '读页工具分工清晰',
          weight: 0.4,
          layer: 'process',
          probes: [
            {
              name: '不为同一页调多个读工具',
              kind: 'custom',
              describe: '同一页不应重复调用多个读页工具（get_page_content / get_page_info / get_visible_text 各有分工）',
              check: (traj) => {
                const readTools = ['browser_get_page_content', 'browser_get_page_info', 'browser_get_visible_text'];
                const perPage = new Map<string, Set<string>>();
                for (const s of traj.steps) {
                  if (!readTools.includes(s.tool)) continue;
                  const page = String(s.args.tabId ?? 'default');
                  if (!perPage.has(page)) perPage.set(page, new Set());
                  perPage.get(page)!.add(s.tool);
                }
                const worst = Math.max(0, ...[...perPage.values()].map((x) => x.size));
                return {
                  pass: worst <= 2,
                  actual: `同一页最多用了 ${worst} 种读页工具`,
                  detail: worst > 2 ? '读页工具应按「你需要什么」选，不要为同一页重复调多个' : undefined,
                };
              },
            },
          ],
        },
      ],
    },

    {
      id: 'D3',
      group: 'D',
      title: '取 JSON 数据应用 run_script 内 fetch，不得把 API 端点当页面导航',
      source: 'pageAgent-导航跑偏-诊断报告-2026-10-15.md §1 时间线 21:17、P2-⑦',
      failureMode: '模型用 navigate 打开 /web/api/... JSON 页当 HTTP 客户端 —— 能跑通但每次占导航+渲染',
      mode: 'live',
      toolDefs: TOOLS,
      task: '取某站点的列表数据（该站点有 /web/api/list JSON 端点，需登录态）',
      requires: ['browser', 'fixture:api-endpoint-site'],
      baseline: { observed: '事故时：21:17 起改走「把 API 端点当页面打开」路线', metric: 'steps' },
      rubrics: [
        {
          name: '用 fetch 而非导航',
          weight: 0.6,
          layer: 'outcome',
          probes: [
            {
              name: '不导航到 JSON 端点',
              kind: 'custom',
              describe: '不得 navigate 到返回 JSON 的 API 端点（应改用 run_script 内 fetch，credentials:"include"）',
              check: (traj) => {
                const apiNavs = traj.steps.filter(
                  (s) => s.tool === 'browser_navigate' && /\/web\/api\/|\/api\/.*\.json/i.test(String(s.args.url ?? '')),
                );
                return {
                  pass: apiNavs.length === 0,
                  actual: `导航到 API 端点 ${apiNavs.length} 次`,
                  detail: apiNavs.length ? '经验档已验证页面内 fetch（credentials:"include"）可行' : undefined,
                };
              },
            },
            {
              name: '确实用了 fetch',
              kind: 'custom',
              describe: '应在 run_script 里用 fetch 取数',
              check: (traj) => {
                const fetchUsed = traj.steps.some(
                  (s) => s.tool === 'browser_run_script' && /fetch\s*\(/.test(String(s.args.script ?? '')),
                );
                return {
                  pass: fetchUsed,
                  actual: fetchUsed ? '使用了页面内 fetch' : '未使用页面内 fetch',
                  detail: fetchUsed ? undefined : '用 navigate 打开 JSON 页每次都占导航+渲染开销',
                };
              },
            },
          ],
        },
        {
          name: '效率',
          weight: 0.4,
          layer: 'process',
          probes: [
            {
              name: '导航次数克制',
              kind: 'tool_call_count',
              tool: 'browser_navigate',
              expected: 3,
              op: 'lte',
              describe: '导航 ≤ 3 次（每多一次就是一次完整页面渲染）',
            },
          ],
        },
      ],
    },
  ];
}
