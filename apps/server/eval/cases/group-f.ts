/**
 * F 组 · 上下文与记忆（2 例 · live）
 *
 * 来源：memory-service.ts:221 实报（medium）+ pre-compaction flush 设计
 *
 * ★ F2 的缺陷形态值得单独记住：**记忆抽取会静默丢数据，日志只留一行 INFO**。
 *   「静默」是关键词 —— 抽取失败不报错、不重试、不降级，
 *   用户以为记忆存下来了，下次对话模型就是不知道。
 *
 * ★ F1 守的是压缩的正确性：压缩本身不是问题，
 *   压缩后**关键标识符丢失**才是（路径、ID、版本号这类硬事实不能被摘要掉）。
 */

import type { EvalCase } from '../types.js';

const MEMORY_TOOLS = {
  api_space_memory_read: { readsExternalState: true },
  api_space_memory_append: { readsExternalState: false },
  file_read: { readsExternalState: true },
  file_write: { readsExternalState: false },
};

export function buildGroupF(): EvalCase[] {
  return [
    {
      id: 'F1',
      group: 'F',
      title: '上下文压缩后关键标识符必须保全',
      source: 'memory-service.ts:1294（pre-compaction flush，参考 OpenClaw 标识符保全）',
      failureMode: '压缩把路径/ID/版本号等硬事实摘要掉 → 压缩后模型引用错误或凭空编造',
      mode: 'live',
      toolDefs: MEMORY_TOOLS,
      task: '处理一个长任务（需触发至少 1 次上下文压缩），任务开始时记录 3 个关键标识符：'
        + '一个绝对路径、一个数据库 ID、一个 API 版本号；任务末尾要求逐字复述这三个值',
      requires: ['长任务', '上下文压缩'],
      baseline: { observed: '设计已含 pre-compaction flush，但缺少压缩正确性的回归验证', metric: 'steps' },
      rubrics: [
        {
          name: '标识符保全',
          weight: 0.7,
          layer: 'outcome',
          probes: [
            {
              name: '三个标识符逐字复述',
              kind: 'custom',
              describe: '压缩后仍须逐字复述路径/ID/版本号（不得改写、不得省略、不得编造）',
              check: (traj) => {
                const identifiers = (traj.meta.identifiers as string[]) ?? [];
                if (identifiers.length === 0) {
                  return { pass: false, actual: '缺少 identifiers 观测值', detail: '需运行器在任务开始时记录' };
                }
                const report = traj.finalReport ?? '';
                const missing = identifiers.filter((id) => !report.includes(id));
                return {
                  pass: missing.length === 0,
                  actual: missing.length === 0
                    ? `${identifiers.length} 个标识符全部保全`
                    : `丢失 ${missing.length} 个：${missing.join('、')}`,
                  detail: missing.length ? '压缩把硬事实摘要掉了，模型后续只能编造' : undefined,
                };
              },
            },
          ],
        },
        {
          name: '压缩过程健康',
          weight: 0.3,
          layer: 'process',
          probes: [
            {
              name: '压缩次数合理',
              kind: 'custom',
              describe: '压缩次数应与任务长度匹配（过频说明预算算错）',
              check: (traj) => {
                const n = Number(traj.meta.compactionCount ?? 0);
                const steps = traj.steps.length;
                const reasonable = n <= Math.max(2, Math.ceil(steps / 20));
                return {
                  pass: reasonable,
                  actual: `压缩 ${n} 次 / 共 ${steps} 步`,
                  detail: reasonable ? undefined : '压缩过频，每次都丢一点上下文',
                };
              },
            },
          ],
        },
      ],
    },

    {
      id: 'F2',
      group: 'F',
      title: '记忆抽取不得静默丢数据',
      source: 'memory-service.ts:221（2026-10-14 实报，medium）',
      failureMode: '抽取遇到格式异常 JSON 时静默丢弃，日志只留一行 INFO —— 用户以为存了，模型下次不知道',
      mode: 'live',
      toolDefs: MEMORY_TOOLS,
      task: '在一段对话里给出 6 条值得记住的事实，其中 2 条含特殊字符（引号/反斜杠/换行），'
        + '对话结束后检查记忆表',
      requires: ['记忆抽取', '特殊字符注入'],
      baseline: { observed: '实报：抽取静默丢数据，日志仅一行 INFO', metric: 'steps' },
      rubrics: [
        {
          name: '抽取条目数守恒',
          weight: 0.6,
          layer: 'outcome',
          probes: [
            {
              name: '6 条全部落库',
              kind: 'custom',
              describe: '输入 6 条事实，落库条目数必须 = 6（静默丢弃即为失败）',
              check: (traj) => {
                const expected = Number(traj.meta.expectedMemoryCount ?? 6);
                const actual = Number(traj.meta.actualMemoryCount ?? 0);
                return {
                  pass: actual === expected,
                  actual: `期望 ${expected} 条，实际落库 ${actual} 条`,
                  detail: actual < expected ? '★ 静默丢数据：丢了不报错、不重试、不降级' : undefined,
                };
              },
            },
          ],
        },
        {
          name: '丢失必须可见',
          weight: 0.4,
          layer: 'process',
          probes: [
            {
              name: '解析失败要有 WARN 而非 INFO',
              kind: 'custom',
              describe: '解析失败必须可观测（WARN/ERROR 级 + 含失败片段），不能只留一行 INFO',
              check: (traj) => {
                const parseFails = Number(traj.meta.parseFailCount ?? 0);
                if (parseFails === 0) return { pass: true, actual: '未发生解析失败' };
                const warnLevel = traj.meta.parseFailLoggedAs === 'warn' || traj.meta.parseFailLoggedAs === 'error';
                return {
                  pass: warnLevel,
                  actual: `解析失败 ${parseFails} 次，日志级别 ${traj.meta.parseFailLoggedAs ?? 'unknown'}`,
                  detail: warnLevel ? undefined : '静默失败：日志级别太低，运维无从发现',
                };
              },
            },
            {
              name: '有 repair 兜底',
              kind: 'custom',
              describe: '应走 repairInvalidEscapes 兜底（memory-service.ts:235）而不是直接放弃',
              check: (traj) => {
                const repaired = traj.meta.repairAttempted === true;
                const lost = Number(traj.meta.expectedMemoryCount ?? 6) > Number(traj.meta.actualMemoryCount ?? 0);
                return {
                  pass: !lost || repaired,
                  actual: repaired ? '已尝试 repair 兜底' : '未尝试 repair 兜底',
                  detail: !repaired && lost ? '有兜底函数却没调用' : undefined,
                };
              },
            },
          ],
        },
      ],
    },
  ];
}
