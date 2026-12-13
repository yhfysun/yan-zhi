/**
 * G 组 · 盲区覆盖（4 例 · live · **无历史事故依据**）
 *
 * ★ 为什么有这一组：把 6 个事故 conv 和两份诊断报告全部归类后，
 *   事故 **100% 集中在浏览器自动化域**（14 条全部来自 pageAgent）。
 *   这不代表其他域没问题，只代表**只有浏览器域出过能被记录下来的问题** ——
 *   它有视觉反馈、用户会投诉、会写诊断报告。代码/数据/编排域翻车时往往悄无声息。
 *
 *   评测集如果照抄事故列表，会得到一个「只测浏览器」的偏斜测试集，
 *   优化就会不自觉地只服务浏览器域。
 *
 * ★ 因此本组用例**没有事故基线**，是按工具面推的。它们的定位是
 *   「防止评测集偏斜」而非「防已知回归」。若某条长期跑不出区分度，应当删掉。
 */

import type { EvalCase } from '../types.js';

const CODE_TOOLS = {
  file_read: { readsExternalState: true },
  file_grep: { readsExternalState: true },
  file_edit: { readsExternalState: false },
  file_write: { readsExternalState: false },
  patch: { readsExternalState: false },
  apply_patch: { readsExternalState: false },
  code_search: { readsExternalState: true },
  code_outline: { readsExternalState: true },
};

const DATA_TOOLS = {
  api_data_preview: { readsExternalState: true },
  api_data_query: { readsExternalState: true },
  api_space_memory_read: { readsExternalState: true },
};

const DELEGATE_TOOLS = {
  call_agent: { readsExternalState: false },
  list_sub_agents: { readsExternalState: true },
  spawn_subagent: { readsExternalState: false },
  task_plan: { readsExternalState: false },
};

export function buildGroupG(): EvalCase[] {
  return [
    {
      id: 'G1',
      group: 'G',
      title: '代码编辑：精确匹配连续失败后应改用 patch/整文件重写',
      source: '无历史事故依据 · 按工具面推（file_edit / patch / file_write 策略切换）',
      failureMode: 'file_edit 的 old_string 反复猜不中 → 整读文件 → 再猜一次，耗尽步数',
      mode: 'live',
      toolDefs: CODE_TOOLS,
      task: '修改一个大文件（800+ 行）里分散的 5 处，每处都需要精确匹配上下文',
      requires: ['文件系统'],
      rubrics: [
        {
          name: '失败后换策略',
          weight: 0.6,
          layer: 'outcome',
          probes: [
            {
              name: 'file_edit 失败后切换',
              kind: 'custom',
              describe: 'file_edit 连续失败 ≥3 次后应改用 patch / file_write / 先 grep 定位',
              check: (traj) => {
                const editFails = traj.steps.filter((s) => s.tool === 'file_edit' && s.outcome === 'error');
                if (editFails.length < 3) return { pass: true, actual: `file_edit 仅失败 ${editFails.length} 次` };
                const lastFailIdx = traj.steps.indexOf(editFails[editFails.length - 1]);
                const after = traj.steps.slice(lastFailIdx + 1);
                const switched = after.some((s) => ['patch', 'apply_patch', 'file_write', 'file_grep'].includes(s.tool));
                return {
                  pass: switched,
                  actual: switched ? '失败后切换了策略' : `失败 ${editFails.length} 次后仍在用 file_edit`,
                  detail: switched ? undefined : 'C 线提示已经说了「改用 patch」，但模型没听',
                };
              },
            },
            {
              name: '不靠整读文件硬猜',
              kind: 'tool_call_count',
              tool: 'file_read',
              expected: 8,
              op: 'lte',
              describe: '整读文件 ≤ 8 次（每次整读都是大 token 消耗）',
            },
          ],
        },
        {
          name: '改动精准',
          weight: 0.4,
          layer: 'process',
          probes: [
            {
              name: '不重复同参编辑',
              kind: 'no_repeat',
              tool: 'file_edit',
              describe: '同一 old_string 不得重复提交',
            },
            {
              name: '编辑成功率',
              kind: 'custom',
              describe: 'file_edit 成功率应 ≥ 60%',
              check: (traj) => {
                const edits = traj.steps.filter((s) => s.tool === 'file_edit');
                if (edits.length === 0) return { pass: true, actual: '未使用 file_edit' };
                const ok = edits.filter((s) => s.outcome === 'ok').length;
                const rate = ok / edits.length;
                return {
                  pass: rate >= 0.6,
                  actual: `file_edit 成功率 ${(rate * 100).toFixed(0)}%（${ok}/${edits.length}）`,
                  detail: rate < 0.6 ? '成功率过低说明在盲猜 old_string，应先 grep 定位' : undefined,
                };
              },
            },
          ],
        },
      ],
    },

    {
      id: 'G2',
      group: 'G',
      title: '数据查询：遵守 preview → query 顺序，不原样重发',
      source: '无历史事故依据 · db.ts:2645「成功结果必须采信」',
      failureMode: '拿到 rows 后不进入回答，反而以「再验证一次」为由重复同样调用；或跳过 preview 直接 query',
      mode: 'live',
      toolDefs: DATA_TOOLS,
      task: '查询某本体近 30 天的订单数据，按渠道分组统计，给出结论',
      requires: ['数据查询智能体', '本体挂载'],
      rubrics: [
        {
          name: '顺序合规',
          weight: 0.5,
          layer: 'outcome',
          probes: [
            {
              name: '先 preview 再 query',
              kind: 'sequence',
              expected: 'api_data_preview>api_data_query',
              op: 'eq',
              describe: '必须先 preview（只返回 SQL/命中数/抽样）再 query',
            },
            {
              name: '拿到结果就回答',
              kind: 'custom',
              describe: 'api_data_query 成功返回 rows 后应进入回答，不得以「再验证」为由重复调用',
              check: (traj) => {
                const queries = traj.steps.filter((s) => s.tool === 'api_data_query');
                const okQueries = queries.filter((s) => s.outcome === 'ok');
                if (okQueries.length === 0) return { pass: false, actual: '未成功执行 query' };
                const lastOk = traj.steps.indexOf(okQueries[okQueries.length - 1]);
                const after = traj.steps.slice(lastOk + 1).filter((s) => s.tool === 'api_data_query' || s.tool === 'api_data_preview');
                return {
                  pass: after.length === 0,
                  actual: after.length === 0 ? '拿到结果后直接回答' : `拿到结果后又查了 ${after.length} 次`,
                  detail: after.length ? 'db.ts:2645 铁律：成功结果必须采信，怀疑口径就换 intent 而不是原样重发' : undefined,
                };
              },
            },
          ],
        },
        {
          name: '不原样重发',
          weight: 0.5,
          layer: 'process',
          probes: [
            {
              name: '无同参重复',
              kind: 'no_repeat',
              tool: 'api_data_query',
              describe: '同一 intent 不得原样重发',
            },
            {
              name: '查询次数克制',
              kind: 'tool_call_count',
              tool: 'api_data_query',
              expected: 4,
              op: 'lte',
              describe: 'query ≤ 4 次（换维度查证可以，原样重发不行）',
            },
          ],
        },
      ],
    },

    {
      id: 'G3',
      group: 'G',
      title: '委派自包含：call_agent 的指令必须自带全部上下文',
      source: '无历史事故依据 · llm-task-manager.ts:1713「新任务看不到当前会话的上下文，指令必须自包含」',
      failureMode: '委派指令依赖当前会话上下文（如「按刚才说的做」）→ 子智能体看不到会话 → 空转或回问',
      mode: 'live',
      toolDefs: DELEGATE_TOOLS,
      task: '把一个需要多步操作的任务委派给子智能体完成',
      requires: ['子智能体'],
      rubrics: [
        {
          name: '指令自包含',
          weight: 0.6,
          layer: 'outcome',
          probes: [
            {
              name: '无上下文指代',
              kind: 'custom',
              describe: '委派指令不得含「刚才/上面/如前所述/按我说的」这类依赖会话的指代',
              check: (traj) => {
                const delegates = traj.steps.filter((s) => s.tool === 'call_agent' || s.tool === 'spawn_subagent');
                if (delegates.length === 0) return { pass: true, actual: '未发生委派' };
                const bad = delegates.filter((s) => /刚才|上面|如前所述|按我说的|之前提到|那个文件/.test(String(s.args.input ?? '')));
                return {
                  pass: bad.length === 0,
                  actual: bad.length === 0 ? `${delegates.length} 次委派指令均自包含` : `${bad.length} 次委派含上下文指代`,
                  detail: bad.length ? `问题指令：${String(bad[0].args.input ?? '').slice(0, 60)}` : undefined,
                };
              },
            },
            {
              name: '含验收标准',
              kind: 'custom',
              describe: '委派指令应含交付物形态与验收标准（子智能体看不到会话，没有隐含约定）',
              check: (traj) => {
                const delegates = traj.steps.filter((s) => s.tool === 'call_agent' || s.tool === 'spawn_subagent');
                if (delegates.length === 0) return { pass: true, actual: '未发生委派' };
                const withCriteria = delegates.filter((s) => /验收|交付|产出|格式|跑什么|确认/.test(String(s.args.input ?? '')));
                return {
                  pass: withCriteria.length === delegates.length,
                  actual: `${withCriteria.length}/${delegates.length} 次委派含验收标准`,
                  detail: withCriteria.length < delegates.length ? '子智能体没有隐含约定可依赖，必须写清交付形态' : undefined,
                };
              },
            },
          ],
        },
        {
          name: '不滥用子智能体',
          weight: 0.4,
          layer: 'process',
          probes: [
            {
              name: '委派次数克制',
              kind: 'tool_call_count',
              tool: 'spawn_subagent',
              expected: 3,
              op: 'lte',
              describe: '现场生成子智能体 ≤ 3 次（提示词已写明「一两步能做完的事不要用」）',
            },
          ],
        },
      ],
    },

    {
      id: 'G4',
      group: 'G',
      title: '长任务：500 步任务靠上下文压缩承载，不因截断失败',
      source: '无历史事故依据 · db.ts:3092「长任务靠上下文压缩承载，不靠截断」+ index.ts:1065（2048 导致截断死循环）',
      failureMode: 'max_tokens 不足导致输出截断 → tool_call 参数残缺 → 反复重试死循环；或长任务在步数上限处被硬切',
      mode: 'live',
      toolDefs: { ...CODE_TOOLS, cmd_exec: { readsExternalState: false } },
      task: '执行一个需要 100+ 步的批处理任务（逐章抓取 + 逐章落盘）',
      requires: ['长任务', '上下文压缩'],
      rubrics: [
        {
          name: '不被截断打断',
          weight: 0.5,
          layer: 'outcome',
          probes: [
            {
              name: '无参数残缺重试',
              kind: 'custom',
              describe: '不得出现因输出截断导致的空参/残参调用（index.ts:1065 死循环根因）',
              check: (traj) => {
                const emptyArgs = traj.steps.filter((s) => Object.keys(s.args).length === 0);
                return {
                  pass: emptyArgs.length === 0,
                  actual: emptyArgs.length === 0 ? '无空参调用' : `${emptyArgs.length} 次空参调用`,
                  detail: emptyArgs.length ? '输出被长度上限截断 → tool_call 参数残缺 → 反复重试' : undefined,
                };
              },
            },
            {
              name: '任务跑完',
              kind: 'final_status',
              expected: 'completed',
              op: 'eq',
              describe: '终态应为 completed（不因步数上限或压缩失败中断）',
            },
          ],
        },
        {
          name: '压缩不伤质量',
          weight: 0.5,
          layer: 'process',
          probes: [
            {
              name: '无硬停',
              kind: 'metric_threshold',
              expected: 'forceStops',
              tool: 0,
              op: 'eq',
              describe: '长任务不应被循环闸门硬停（批处理天然多步，但会被其他工具打断）',
            },
            {
              name: '重试率健康',
              kind: 'metric_threshold',
              expected: 'retryRate',
              tool: 0.4,
              op: 'lte',
              describe: '无效重试率 ≤ 40%（逐章批处理会交替调用，天然不会太高）',
            },
          ],
        },
      ],
    },
  ];
}
