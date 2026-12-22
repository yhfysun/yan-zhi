import { describe, it, expect } from 'vitest';
import {
  classifyPressure, initialPressureState, DEFAULT_PRESSURE_THRESHOLDS,
  pressureThresholdsFromEnv, updatePressureRuntime, getPressureRuntime,
  shouldCheckpointEveryStep, resetPressureRuntime,
  pressurePausePolicyFromEnv, shouldPauseTasksForPressure,
} from '../src/services/system-pressure';

const cfg = DEFAULT_PRESSURE_THRESHOLDS; // warn<0.15 crit<0.08, confirmCount=2
const s = (memFreeRatio: number, cpuPct = 0) => ({ memFreeRatio, cpuPct });

describe('classifyPressure 迟滞防抖', () => {
  it('正常内存不升级', () => {
    const r = classifyPressure(s(0.5), initialPressureState(), cfg);
    expect(r.level).toBe('normal');
  });

  it('升到 critical 需连续 confirmCount 次命中，第一次仍停在旧档', () => {
    let st = initialPressureState();
    const first = classifyPressure(s(0.05), st, cfg); // 首次命中 critical 候选
    expect(first.level).toBe('normal');
    st = first.state;
    const second = classifyPressure(s(0.05), st, cfg); // 第二次确认
    expect(second.level).toBe('critical');
  });

  it('先 warn 再 critical：逐级升级，各需确认', () => {
    let st = initialPressureState();
    st = classifyPressure(s(0.10), st, cfg).state; // warn 候选1
    const warn1 = classifyPressure(s(0.10), st, cfg); // warn 候选2 → warn
    expect(warn1.level).toBe('warn');
    let st2 = warn1.state;
    st2 = classifyPressure(s(0.05), st2, cfg).state; // crit 候选1，仍 warn
    const crit = classifyPressure(s(0.05), st2, cfg); // crit 确认
    expect(crit.level).toBe('critical');
  });

  it('恢复立即降级（机器变空闲马上解除保存模式）', () => {
    let st = { level: 'critical' as const, pendingLevel: 'critical' as const, pendingCount: 0 };
    const r = classifyPressure(s(0.9), st, cfg);
    expect(r.level).toBe('normal');
  });

  it('CPU 维度：高占用计入（默认按内存判，CPU 阈值 90/96）', () => {
    let st = initialPressureState();
    st = classifyPressure(s(0.5, 97), st, cfg).state;
    const r = classifyPressure(s(0.5, 97), st, cfg);
    expect(r.level).toBe('critical');
  });

  it('抖动（critical→normal→critical）不会因单次尖峰误升级', () => {
    let st = initialPressureState();
    st = classifyPressure(s(0.05), st, cfg).state; // crit 候选1
    st = classifyPressure(s(0.5), st, cfg).state;  // 回落 → 计数清零
    const r = classifyPressure(s(0.05), st, cfg);  // 又尖峰，但仍是候选1
    expect(r.level).toBe('normal');
  });
});

describe('压力模式与配置', () => {
  it('正常档不逐步落盘，warn/critical 持续开启', () => {
    resetPressureRuntime();
    expect(shouldCheckpointEveryStep()).toBe(false);
    updatePressureRuntime('warn', s(0.12, 50), 10);
    expect(getPressureRuntime()).toMatchObject({ level: 'warn', checkpointEveryStep: true, updatedAt: 10 });
    expect(shouldCheckpointEveryStep()).toBe(true);
    updatePressureRuntime('critical', s(0.05, 98), 20);
    expect(getPressureRuntime().level).toBe('critical');
    expect(shouldCheckpointEveryStep()).toBe(true);
    updatePressureRuntime('normal', s(0.8, 5), 30);
    expect(shouldCheckpointEveryStep()).toBe(false);
  });

  it('环境变量可配置阈值，非法值回退默认，内存比例钳位', () => {
    const cfg = pressureThresholdsFromEnv({
      YZ_PRESSURE_WARN_MEM_FREE: '0.2',
      YZ_PRESSURE_CRITICAL_MEM_FREE: '2',
      YZ_PRESSURE_WARN_CPU: 'bad',
      YZ_PRESSURE_CRITICAL_CPU: '99',
      YZ_PRESSURE_CONFIRM: '0',
    });
    expect(cfg.warnMemFreeRatio).toBe(0.2);
    expect(cfg.criticalMemFreeRatio).toBe(1);
    expect(cfg.warnCpuPct).toBe(DEFAULT_PRESSURE_THRESHOLDS.warnCpuPct);
    expect(cfg.criticalCpuPct).toBe(99);
    expect(cfg.confirmCount).toBe(1);
  });

  it('自动暂停默认只在 critical 触发，恢复到 normal 才解除', () => {
    resetPressureRuntime();
    updatePressureRuntime('warn', s(0.12, 50), 10, 'critical');
    expect(shouldPauseTasksForPressure()).toBe(false);
    updatePressureRuntime('critical', s(0.05, 98), 20, 'critical');
    expect(shouldPauseTasksForPressure()).toBe(true);
    // critical → warn 仍处于更严重的运行状态，critical 策略继续保持暂停
    updatePressureRuntime('warn', s(0.12, 50), 30, 'critical');
    expect(shouldPauseTasksForPressure()).toBe(true);
    updatePressureRuntime('normal', s(0.8, 5), 40, 'critical');
    expect(shouldPauseTasksForPressure()).toBe(false);
  });

  it('自动暂停策略可关闭或提前到 warn', () => {
    expect(pressurePausePolicyFromEnv({})).toBe('critical');
    expect(pressurePausePolicyFromEnv({ YZ_PRESSURE_AUTO_PAUSE: 'off' })).toBe('off');
    expect(pressurePausePolicyFromEnv({ YZ_PRESSURE_AUTO_PAUSE: 'warn' })).toBe('warn');
    resetPressureRuntime();
    updatePressureRuntime('warn', s(0.12, 50), 10, 'warn');
    expect(shouldPauseTasksForPressure()).toBe(true);
  });
});
