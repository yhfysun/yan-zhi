/**
 * pass^k 任务集核心库单测（2026-12-31 P0-1）。
 *
 * 直接 import bin/passk-lib.mjs（单源，无 TS 编译依赖）。钉住：
 * ① schema 校验全部分支；② 五类判定条件的命中/未命中/非法正则；③ 聚合口径
 * （pass^1 vs pass^k 语义差异是本指标的灵魂，必须钉死）；④ SSE 帧解析。
 */
import { describe, it, expect } from 'vitest';
import {
  validateTaskSet,
  evaluateChecks,
  aggregateRuns,
  parseSseChunk,
  TASKSET_SCHEMA_VERSION,
} from '../../../bin/passk-lib.mjs';

const goodTask = () => ({
  id: 't1',
  prompt: '做一件事',
  expect: { mustInclude: ['done'] },
});

describe('validateTaskSet', () => {
  it('★★ 合法任务集通过', () => {
    const ts = { schemaVersion: TASKSET_SCHEMA_VERSION, tasks: [goodTask(), { ...goodTask(), id: 't2', mode: 'dev', critical: false, tags: ['x'] }] };
    expect(validateTaskSet(ts)).toEqual({ ok: true, errors: [] });
  });

  it('★★ 结构错误的全部分支都能报出来', () => {
    expect(validateTaskSet(null).ok).toBe(false);
    expect(validateTaskSet({ schemaVersion: 99, tasks: [] }).errors.length).toBeGreaterThanOrEqual(2);
    const r = validateTaskSet({
      schemaVersion: TASKSET_VERSION_SAFE(),
      tasks: [
        { prompt: 'no-id', expect: { mustInclude: ['x'] } },
        { id: 'dup', prompt: 'p', expect: { mustInclude: ['x'] } },
        { id: 'dup', prompt: 'p', expect: { mustInclude: ['x'] } },
        { id: 'no-expect', prompt: 'p' },
        { id: 'bad-mode', prompt: 'p', mode: 'Bad_Mode', expect: { mustInclude: ['x'] } },
        { id: 'empty-expect', prompt: 'p', expect: {} },
        { id: 'bad-fm', prompt: 'p', expect: { fileMatches: [{ path: 'a' }] } },
        { id: 'bad-critical', prompt: 'p', expect: { mustInclude: ['x'] }, critical: 'yes' },
      ],
    });
    expect(r.ok).toBe(false);
    const joined = r.errors.join('\n');
    expect(joined).toContain('id 必须是非空字符串');
    expect(joined).toContain('重复');
    expect(joined).toContain('expect 必须是对象');
    expect(joined).toContain('mode 非法');
    expect(joined).toContain('至少要有一条判定条件');
    expect(joined).toContain('mustInclude 或 regex');
    expect(joined).toContain('critical 必须是布尔');
  });

  function TASKSET_VERSION_SAFE() { return TASKSET_SCHEMA_VERSION; }
});

describe('evaluateChecks · 五类判定', () => {
  const files = { 'a/b.md': 'line1\n关键结论 here\nline3', 'empty.txt': '' };

  it('★★ mustInclude / mustNotInclude（终态回复）', () => {
    const r = { finalAnswer: '任务 done，见 a/b.md', files: {} };
    expect(evaluateChecks(r, { mustInclude: ['done'] }).passed).toBe(true);
    expect(evaluateChecks(r, { mustInclude: ['完成'] }).passed).toBe(false);
    expect(evaluateChecks(r, { mustNotInclude: ['done'] }).passed).toBe(false);
    expect(evaluateChecks(r, { mustNotInclude: ['失败'] }).passed).toBe(true);
  });

  it('★★ fileExists：缺文件/空文件/存在三分支', () => {
    const r = { finalAnswer: '', files };
    expect(evaluateChecks(r, { fileExists: ['a/b.md'] }).passed).toBe(true);
    expect(evaluateChecks(r, { fileExists: ['missing.txt'] }).failures[0]).toContain('missing.txt');
    expect(evaluateChecks(r, { fileExists: ['empty.txt'] }).passed).toBe(true);
  });

  it('★★ fileMatches：mustInclude / regex / 非法正则', () => {
    const r = { finalAnswer: '', files };
    expect(evaluateChecks(r, { fileMatches: [{ path: 'a/b.md', mustInclude: '关键结论' }] }).passed).toBe(true);
    expect(evaluateChecks(r, { fileMatches: [{ path: 'a/b.md', regex: '^关键', flags: 'm' }] }).passed).toBe(true);
    expect(evaluateChecks(r, { fileMatches: [{ path: 'a/b.md', regex: '^不存在的行' }] }).passed).toBe(false);
    const bad = evaluateChecks(r, { fileMatches: [{ path: 'a/b.md', regex: '[unclosed' }] });
    expect(bad.failures[0]).toContain('非法正则');
    expect(evaluateChecks(r, { fileMatches: [{ path: 'missing', mustInclude: 'x' }] }).failures[0]).toContain('不存在');
  });

  it('★★ responseMatches：s 兜底 flags + 非法正则', () => {
    const r = { finalAnswer: '第一行\n第二行 done', files: {} };
    expect(evaluateChecks(r, { responseMatches: [{ regex: '第一行[\\s\\S]*done' }] }).passed).toBe(true);
    expect(evaluateChecks(r, { responseMatches: [{ regex: '第一行.*done' }] }).passed).toBe(true); // 默认 s
    expect(evaluateChecks(r, { responseMatches: [{ regex: '(' }] }).failures[0]).toContain('非法正则');
  });

  it('★ 空结果对象不炸', () => {
    expect(evaluateChecks(undefined, { mustInclude: ['x'] }).passed).toBe(false);
    expect(evaluateChecks({ finalAnswer: '', files: null }, { mustInclude: ['x'] }).passed).toBe(false);
  });
});

describe('aggregateRuns · pass^1 与 pass^k 的语义差', () => {
  it('★★ 同一任务：3 跑 2 过 → pass1=2/3 但 passK=0（全对才算过）', () => {
    const runs = [
      { taskId: 'a', runIndex: 0, passed: true, failures: [] },
      { taskId: 'a', runIndex: 1, passed: true, failures: [] },
      { taskId: 'a', runIndex: 2, passed: false, failures: ['mustInclude: 缺「done」'] },
    ];
    const agg = aggregateRuns(runs);
    expect(agg.pass1).toBeCloseTo(2 / 3);
    expect(agg.passK).toBe(0);
    expect(agg.perTask[0].failures[0]).toContain('run2');
  });

  it('★★ 多任务混合：pass1 是单次通过率均值，passK 只数全对任务', () => {
    const mk = (taskId, idx, passed) => ({ taskId, runIndex: idx, passed, failures: [] });
    const runs = [
      mk('a', 0, true), mk('a', 1, true), // 全对
      mk('b', 0, true), mk('b', 1, false), // 半对
      mk('c', 0, false), mk('c', 1, false), // 全挂
    ];
    const agg = aggregateRuns(runs);
    expect(agg.pass1).toBeCloseTo((1 + 0.5 + 0) / 3);
    expect(agg.passK).toBeCloseTo(1 / 3);
    expect(agg.perTask.find((t) => t.taskId === 'b').allPassed).toBe(false);
    expect(agg.perTask.find((t) => t.taskId === 'c').critical).toBe(false);
  });

  it('★★ 成本与时长汇总 + 运行错误收集', () => {
    const runs = [
      { taskId: 'a', runIndex: 0, passed: true, failures: [], costTokens: 100, durationMs: 1000 },
      { taskId: 'a', runIndex: 1, passed: false, failures: [], costTokens: 250, durationMs: 2500, error: '超时' },
    ];
    const agg = aggregateRuns(runs);
    expect(agg.totalCostTokens).toBe(350);
    expect(agg.totalDurationMs).toBe(3500);
    expect(agg.runErrors[0]).toContain('超时');
    expect(agg.perTask[0].critical).toBe(false);
  });

  it('★ 空输入不炸', () => {
    const agg = aggregateRuns([]);
    expect(agg.pass1).toBe(0);
    expect(agg.passK).toBe(0);
    expect(agg.perTask).toEqual([]);
  });

  it('★ critical 与 tags 透传', () => {
    const agg = aggregateRuns([{ taskId: 'a', runIndex: 0, passed: true, failures: [], critical: true, tags: ['office'] }]);
    expect(agg.perTask[0].critical).toBe(true);
    expect(agg.perTask[0].tags).toEqual(['office']);
  });
});

describe('parseSseChunk', () => {
  it('★★ 标准 event+data 帧', () => {
    const evs = parseSseChunk('event: task:completed\ndata: {}\n\n');
    expect(evs).toEqual([{ event: 'task:completed', data: '{}' }]);
  });

  it('★ 多行 data 拼接；无 event 只有 data 也能解析', () => {
    const evs = parseSseChunk('data: {"a":\ndata: 1}\n\n');
    expect(evs[0].data).toBe('{"a":\n1}');
    const onlyData = parseSseChunk('data: plain\n\n');
    expect(onlyData[0].event).toBe('');
    expect(onlyData[0].data).toBe('plain');
  });

  it('★ 空输入返回空数组', () => {
    expect(parseSseChunk('')).toEqual([]);
  });
});
