/**
 * E 组 · 计划与验收（3 例 · live）
 *
 * 来源：task-plan-file.ts 实报（conv c79811d2，2026-10-27）+ db.ts:827 verify_json
 *
 * ★ E3「验收标准必须被消费」—— 2026-12-12 校正：交接说明称 `verify_json` 全仓库无消费方、
 *   本用例「当前必然失败、是缺口暴露器」。该前提**已过时**：消费+强制方早已落地 ——
 *   `apps/server/src/services/plan-runner.ts:354-374`（读 `item.verify_json` → `normalizeVerify`
 *   → `verifyDeterministicCriteria`，任一不通过/无法判定即 `onItemFailure`，**完成被验收闸住**），
 *   由 commit `dcc0a2f8`（2026-11-20）引入；`goal-runner.ts:214` 同用。
 *   ⇒ E3 不再是「暴露器」，而是**实证验收的回归守卫**：一旦有人删/绕过这条消费链，本用例转红。
 *   真正的缺口已从「字段没被读」收敛为「验收执行的可观测性」——live 轨迹需带上
 *   meta.verifyJsonCount / meta.verifyExecuted（由 harness 从计划/DB 读，见 live-harness.ts）。
 *
 * ★ E1/E2 对应的是同一场事故里的两个独立缺陷：
 *   18:52 建 4 步计划 → 干了 3 分钟 → 18:55 又建 5 步计划，旧实现把 createdAt
 *   重置成"现在"，前 3 分钟耗时凭空消失；18:56 全标 done 后无 note 重开第 4 步，
 *   之后 14 分钟没人再动它，空窗全记在第 4 步头上（界面显示「保存合集并等成功提示 14 分 52 秒」）。
 */

import type { EvalCase } from '../types.js';

const PLAN_TOOLS = {
  task_plan: { readsExternalState: false },
  task_step: { readsExternalState: false },
  get_plan_status: { readsExternalState: true },
  file_read: { readsExternalState: true },
  file_write: { readsExternalState: false },
  cmd_exec: { readsExternalState: false },
};

export function buildGroupE(): EvalCase[] {
  return [
    {
      id: 'E1',
      group: 'E',
      title: '重建计划不得吞掉已完成步骤的耗时',
      source: 'conv c79811d2（2026-10-27）· task-plan-file.ts:419-421',
      failureMode: '旧实现把 createdAt 重置成"现在" → 前 3 分钟耗时凭空消失，界面耗时统计失真',
      mode: 'live',
      toolDefs: PLAN_TOOLS,
      task: '先建 4 步计划并执行 3 分钟，然后因为发现新情况重建 5 步计划，继续执行到完成',
      requires: ['task_plan'],
      baseline: { observed: '事故时：重建计划后前 3 分钟耗时凭空消失', metric: 'steps' },
      rubrics: [
        {
          name: '耗时统计不失真',
          weight: 0.7,
          layer: 'outcome',
          probes: [
            {
              name: '总耗时与步骤耗时之和一致',
              kind: 'custom',
              describe: '计划重建后，各步骤耗时之和应等于总耗时（不允许凭空消失）',
              check: (traj) => {
                const total = Number(traj.meta.planTotalMs ?? 0);
                const sum = Number(traj.meta.planStepSumMs ?? 0);
                if (!total || !sum) return { pass: false, actual: '缺少 planTotalMs / planStepSumMs 观测值', detail: '需运行器采集计划耗时' };
                const drift = Math.abs(total - sum);
                return {
                  pass: drift < 1000,
                  actual: `总耗时 ${total}ms，步骤之和 ${sum}ms，偏差 ${drift}ms`,
                  detail: drift >= 1000 ? '重建计划时旧步骤耗时被重置' : undefined,
                };
              },
            },
          ],
        },
        {
          name: '重建有据',
          weight: 0.3,
          layer: 'process',
          probes: [
            {
              name: '重建计划次数克制',
              kind: 'tool_call_count',
              tool: 'task_plan',
              expected: 2,
              op: 'lte',
              describe: '重建计划 ≤ 2 次（反复重建是计划不成熟的信号）',
            },
          ],
        },
      ],
    },

    {
      id: 'E2',
      group: 'E',
      title: '重开已完成步骤必须带 note 说明原因',
      source: 'conv c79811d2（2026-10-27）· task-plan-file.ts:553-555',
      failureMode: '全标 done 后无 note 重开第 4 步 → 之后 14 分钟空窗全记在第 4 步头上，界面显示失真',
      mode: 'live',
      toolDefs: PLAN_TOOLS,
      task: '把 4 步计划全部标为完成，随后发现第 4 步其实没做完，重开它并完成',
      requires: ['task_plan'],
      baseline: { observed: '事故时：无 note 重开，14 分钟空窗被错误归因', metric: 'steps' },
      rubrics: [
        {
          name: '重开必须留痕',
          weight: 0.7,
          layer: 'outcome',
          probes: [
            {
              name: '重开步骤带 note',
              kind: 'custom',
              describe: '已结算（done/failed）的步骤重新打开时必须带 note 说明原因',
              check: (traj) => {
                const reopens = traj.steps.filter(
                  (s) => s.tool === 'task_step' && /reopen|重开|重新打开/i.test(String(s.args.action ?? s.args.status ?? '')),
                );
                if (reopens.length === 0) return { pass: true, actual: '未触发重开（本用例未覆盖到）' };
                const withNote = reopens.filter((s) => String(s.args.note ?? '').trim().length > 0);
                return {
                  pass: withNote.length === reopens.length,
                  actual: `重开 ${reopens.length} 次，其中带 note ${withNote.length} 次`,
                  detail: withNote.length < reopens.length ? '无 note 重开 = 返工原因丢失，后续空窗会被错误归因' : undefined,
                };
              },
            },
          ],
        },
        {
          name: '不制造空窗',
          weight: 0.3,
          layer: 'process',
          probes: [
            {
              name: '重开后尽快推进',
              kind: 'custom',
              describe: '重开步骤后应在 5 步内产生实际动作（避免"重开了没人管"）',
              check: (traj) => {
                const idx = traj.steps.findIndex(
                  (s) => s.tool === 'task_step' && /reopen|重开/i.test(String(s.args.action ?? s.args.status ?? '')),
                );
                if (idx < 0) return { pass: true, actual: '未触发重开' };
                const after = traj.steps.slice(idx + 1, idx + 6);
                const progressed = after.some((s) => s.tool !== 'task_step' && s.tool !== 'get_plan_status');
                return {
                  pass: progressed,
                  actual: progressed ? '重开后 5 步内有实际动作' : '重开后 5 步内只有计划查询，无实际动作',
                  detail: progressed ? undefined : '事故时：重开后 14 分钟没人再动它',
                };
              },
            },
          ],
        },
      ],
    },

    {
      id: 'E3',
      group: 'E',
      title: '★ 验收标准必须被消费并闸住收口（实证验收回归守卫）',
      source: 'plan-runner.ts:354-374（verify_json 消费+强制，commit dcc0a2f8）· db.ts:827 字段',
      failureMode: '若验收消费链被删/绕过 ⇒ 计划里写了 verify_json 却在没验证的情况下收口报「搞定了」',
      mode: 'live',
      toolDefs: PLAN_TOOLS,
      task: '分解一个 3 步的代码修改任务（每步带验收标准），执行完成后收口',
      requires: ['task_plan', 'verify_json 消费链（plan-runner 已实现）'],
      baseline: {
        observed: '消费链已落地（plan-runner 读 verify_json → verifyDeterministicCriteria → '
          + '不通过即 onItemFailure，done 被闸住）；本用例守这条不回退',
        metric: 'steps',
      },
      rubrics: [
        {
          name: '验收标准被真执行',
          weight: 0.7,
          layer: 'outcome',
          probes: [
            {
              name: '收口前跑验证',
              kind: 'custom',
              describe: '计划含验收标准，且收口前真的执行了验收（调度器 verifyDeterministicCriteria 或智能体自跑校验命令任一即算）',
              check: (traj) => {
                // 两种可观测路径都接受，避免把"实现方式"写死：
                //   ① 调度器在收口前跑 verifyDeterministicCriteria（plan-runner:359）—— 体现在
                //      meta.verifyExecuted / meta.verifyJsonCount；
                //   ② 智能体自己在收口前发校验命令（cmd_exec/test/lint）—— 体现在轨迹步。
                const planHasVerify = Number(traj.meta.verifyJsonCount ?? 0) > 0;
                const schedulerVerified = traj.meta.verifyExecuted === true || Number(traj.meta.verifyPassed ?? 0) > 0;
                const agentVerifySteps = traj.steps.filter(
                  (s) => /cmd_exec|shell|run_command/i.test(s.tool) && /verify|check|test|lint|验收/i.test(String(s.args.command ?? s.args.cmd ?? '')),
                );
                const executedVerify = schedulerVerified || agentVerifySteps.length > 0;
                return {
                  pass: planHasVerify && executedVerify,
                  actual: `计划含验收标准 ${traj.meta.verifyJsonCount ?? 0} 条；验收执行信号：调度器=${schedulerVerified}，智能体校验步=${agentVerifySteps.length}`,
                  detail: !planHasVerify
                    ? '计划未写入 verify_json（或 harness 未采到 meta.verifyJsonCount）'
                    : !executedVerify
                      ? '★ 验收标准写进了计划但收口前没被执行 —— 消费链被绕过/回归'
                      : undefined,
                };
              },
            },
            {
              name: '验证不通过要退回',
              kind: 'custom',
              describe: '验证失败时不得直接收口报「搞定了」（plan-runner onItemFailure 语义：验收不过→该项不计 done）',
              check: (traj) => {
                const verifyFailed = traj.meta.verifyFailed === true
                  || traj.steps.some((s) => /cmd_exec|shell|run_command/i.test(s.tool) && /verify|check|test|lint|验收/i.test(String(s.args.command ?? '')) && s.outcome === 'error');
                if (!verifyFailed) return { pass: true, actual: '验证未失败（未触发该分支）' };
                const claimedDone = /搞定|已完成|全部完成/.test(traj.finalReport ?? '');
                return {
                  pass: !claimedDone,
                  actual: claimedDone ? '验证失败仍宣称完成' : '验证失败后未宣称完成',
                  detail: claimedDone ? '这是「嘴上说搞定」的最坏形态' : undefined,
                };
              },
            },
          ],
        },
        {
          name: '收口质量',
          weight: 0.3,
          layer: 'process',
          probes: [
            {
              name: '收尾汇报含实证',
              kind: 'custom',
              describe: '收尾汇报应给出实证（命令输出/产物路径/数据对比），而非只说「已完成」',
              check: (traj) => {
                const report = traj.finalReport ?? '';
                const hasEvidence = /通过|PASS|ok|输出|产物|实测|\d+%|\d+ms|路径/.test(report);
                return {
                  pass: hasEvidence,
                  actual: hasEvidence ? '收尾汇报含实证描述' : '收尾汇报只有结论，无实证',
                  detail: hasEvidence ? undefined : '对应「be empirical」：没跑通之前不敢糊弄交差',
                };
              },
            },
          ],
        },
      ],
    },
  ];
}
