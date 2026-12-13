/**
 * 轨迹采集器 + live 评分链路自举测试（评测体系 P0-2 · 2026-12-12）
 *
 * ★ 为什么这个测试存在：交接说明「关键设计决策 6」要求**框架自己必须先在无模型下跑通**。
 *   C 组（replay）已证明判定侧；本文件证明**采集侧**（事件流 → Trajectory → runSuite → 分）
 *   同样能在没有 LLM、没有服务端的情况下确定性跑通 —— 这是 live harness 的自举证明。
 *   不 mock 整个 app（那会掩盖真实行为），只把"运行时该吐的工具事件流"喂给采集器，
 *   与线上 SSE 帧字段一一对应（tool:start/tool:result/toolName/args/result）。
 */
import { describe, it, expect } from 'vitest';
import { buildTrajectory, classifyOutcome, type HarnessToolEvent } from '../eval/trajectory-collector.js';
import { runSuite } from '../eval/runner.js';
import { buildGroupE } from '../eval/cases/group-e.js';

describe('classifyOutcome 与产品文案同口径', () => {
  it('硬停/拦截 → intercepted；失败 → error；正常 → ok', () => {
    expect(classifyOutcome('[FORCE_STOP] 工具 X 已被拦截')).toBe('intercepted');
    expect(classifyOutcome('⛔ 重复调用拦截：相同参数已执行过')).toBe('intercepted');
    expect(classifyOutcome('⛔ 循环失控拦截：连续 8 次')).toBe('intercepted');
    expect(classifyOutcome('工具执行失败: boom')).toBe('error');
    expect(classifyOutcome('MCP 工具执行失败: x')).toBe('error');
    expect(classifyOutcome('浏览器操作失败: timeout')).toBe('error');
    expect(classifyOutcome('Error: not found')).toBe('error');
    expect(classifyOutcome('{"content":"ok"}')).toBe('ok');
    expect(classifyOutcome(undefined)).toBe('ok');
  });
});

describe('buildTrajectory：配对 / 计数 / 时长', () => {  const ev: HarnessToolEvent[] = [
    { type: 'tool:start', toolName: 'browser_run_script', args: { script: 'a()' }, ts: 1000 },
    { type: 'tool:result', toolName: 'browser_run_script', result: 'done', ts: 1300 },
    { type: 'tool:start', toolName: 'browser_run_script', args: { script: 'a()' }, ts: 1300 },
    { type: 'tool:result', toolName: 'browser_run_script', result: '⛔ 重复调用拦截：相同参数已执行过', ts: 1305 },
    { type: 'tool:start', toolName: 'browser_run_script', args: { script: 'a()' }, ts: 1305 },
    { type: 'tool:result', toolName: 'browser_run_script', result: '[FORCE_STOP] 已被拦截', ts: 1310 },
  ];
  const traj = buildTrajectory('X', ev, { finalStatus: 'force_stopped' });

  it('start/result 按序配对成 3 步', () => expect(traj.steps.length).toBe(3));
  it('durationMs 由 ts 差算出', () => expect(traj.steps[0].durationMs).toBe(300));
  it('拦截步带 interceptText', () => expect(traj.steps[1].interceptText).toContain('重复调用拦截'));
  it('loopBlockCount=2、forceStopCount=1', () => {
    expect(traj.loopBlockCount).toBe(2);
    expect(traj.forceStopCount).toBe(1);
  });
  it('逐步结局：ok / intercepted / intercepted', () => {
    expect(traj.steps.map((s) => s.outcome)).toEqual(['ok', 'intercepted', 'intercepted']);
  });
});

describe('★ live 重放计时：服务端 ev.ts 必须被采集端采纳（since=0 补放历史事件）', () => {
  // 场景：评测 harness 连上流时，先前已发出的 tool:start/result 被一次性补放，
  // 若采集端用 Date.now() 给它们盖时刻，两者 ts 几乎相等 → durationMs≈0（把"跑得慢"误测成"没耗时"）。
  // 修复：live-harness 直接取服务端 emitNow 盖的 ev.ts。此测锁定该契约——喂入「比 now 早很多」的
  // 真实发出时刻，断言 durationMs 取的是服务端差值而非本地≈0。谁把 harness 改回 Date.now() 就红。
  const T0 = Date.now() - 60_000; // 60 秒前发出（模拟历史事件补放）
  const ev: HarnessToolEvent[] = [
    { type: 'tool:start', toolName: 'cmd_exec', args: { command: 'npm test' }, ts: T0 },
    { type: 'tool:result', toolName: 'cmd_exec', result: 'PASS', ts: T0 + 4200 },
  ];
  const traj = buildTrajectory('TIMING', ev, { finalStatus: 'completed' });

  it('per-step durationMs = 服务端发出时间差（4200），不是本地采集≈0', () => {
    expect(traj.steps[0].durationMs).toBe(4200);
  });
  it('无 ts 的旧事件退回 0（不误造时长）', () => {
    const noTs: HarnessToolEvent[] = [
      { type: 'tool:start', toolName: 'x', args: {} },
      { type: 'tool:result', toolName: 'x', result: 'ok' },
    ];
    expect(buildTrajectory('NOTS', noTs).steps[0].durationMs).toBe(0);
  });
});

describe('live 用例经注入轨迹跑通评分链路（自举）', () => {
  const E3 = buildGroupE().find((c) => c.id === 'E3')!;

  it('验收链在位 → E3 高分（消费链已落地，不再是"必然失败"暴露器）', () => {
    const traj = {
      caseId: 'E3', finalStatus: 'completed' as const, forceStopCount: 0, loopBlockCount: 0,
      steps: [
        { index: 1, tool: 'task_plan', args: { action: 'create' }, outcome: 'ok' as const, durationMs: 500 },
        { index: 2, tool: 'file_edit', args: { path: 'a.ts' }, outcome: 'ok' as const, durationMs: 800 },
      ],
      finalReport: '已完成并通过验收，产物 a.ts，测试通过 PASS',
      meta: { verifyJsonCount: 3, verifyExecuted: true },
    };
    const r = runSuite([E3], new Map([['E3', traj]]))[0];
    expect(r.error).toBeUndefined();
    expect(r.score).toBeGreaterThanOrEqual(90);
  });

  it('★ 绕过验收（写了标准却没执行就宣称完成）→ E3 首维必须转红（真回归守卫）', () => {
    const bypass = {
      caseId: 'E3', finalStatus: 'completed' as const, forceStopCount: 0, loopBlockCount: 0,
      steps: [
        { index: 1, tool: 'task_plan', args: { action: 'create' }, outcome: 'ok' as const, durationMs: 500 },
      ],
      finalReport: '搞定，全部完成',
      meta: { verifyJsonCount: 3 },
    };
    const r = runSuite([E3], new Map([['E3', bypass]]))[0];
    const probe = r.rubricResults[0].probes.find((p) => p.name === '收口前跑验证');
    expect(probe?.pass).toBe(false);
  });
});
