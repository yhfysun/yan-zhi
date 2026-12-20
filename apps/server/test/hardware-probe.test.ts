/**
 * 硬件体检测试（2026-12-20）。
 *
 * 为什么值得测：
 *   1) 用户明确要求「检查当前机器性能是否满足」——分档判定错了会误导用户盲装 10GB 或放弃可用配置；
 *   2) nvidia-smi 解析 / 无卡降级 / 命令失败必须稳，体检不该让主流程崩；
 *   3) 判定是纯函数，直接喂 MachineFacts 断言各档边界，不依赖真机显卡。
 */
import { describe, expect, it } from 'vitest';
import {
  inspectMachine,
  parseNvidiaSmiCsv,
  recommendTier,
  formatHardwareHint,
  type MachineFacts,
} from '../src/services/hardware-probe.js';
import type { RunCmdResult } from '../src/services/exec-cmd.js';

function machine(overrides: Partial<MachineFacts> = {}): MachineFacts {
  return {
    platform: 'win32',
    arch: 'x64',
    cpuCount: 8,
    totalMemoryBytes: 32 * 1024 ** 3,
    freeMemoryBytes: 16 * 1024 ** 3,
    diskFreeBytes: 200 * 1024 ** 3,
    gpu: { detected: true, name: 'RTX 4070', vramGb: 12, driverVersion: '551.0', source: 'nvidia-smi' },
    detectedAt: 1,
    ...overrides,
  };
}

function ok(stdout = ''): RunCmdResult {
  return { ok: true, code: 0, stdout, stderr: '', error: '', timedOut: false };
}
function failRun(): RunCmdResult {
  return { ok: false, code: 1, stdout: '', stderr: 'nvidia-smi not found', error: 'failed', timedOut: false };
}

describe('parseNvidiaSmiCsv', () => {
  it('解析 name,memory.total(MiB),driver_version', () => {
    const parsed = parseNvidiaSmiCsv('NVIDIA GeForce RTX 4070, 12288, 551.23\n');
    expect(parsed).not.toBeNull();
    expect(parsed!.name).toContain('RTX 4070');
    expect(parsed!.vramGb).toBe(12);
    expect(parsed!.driverVersion).toBe('551.23');
  });

  it('跳过表头与空行', () => {
    const parsed = parseNvidiaSmiCsv('name, memory.total [MiB], driver_version\nNVIDIA A100, 40960, 535.0\n');
    expect(parsed?.vramGb).toBe(40);
  });

  it('无有效行返回 null', () => {
    expect(parseNvidiaSmiCsv('')).toBeNull();
    expect(parseNvidiaSmiCsv('name, memory.total')).toBeNull();
  });
});

describe('inspectMachine', () => {
  it('nvidia-smi 可用时解析显存', async () => {
    const facts = await inspectMachine({
      locate: async () => 'C:/Windows/System32/nvidia-smi.exe',
      run: async () => ok('NVIDIA RTX 3060, 12288, 551.0\n'),
      now: () => 12345,
    });
    expect(facts.gpu.detected).toBe(true);
    expect(facts.gpu.vramGb).toBe(12);
    expect(facts.detectedAt).toBe(12345);
    expect(facts.cpuCount).toBeGreaterThan(0);
  });

  it('nvidia-smi 不存在时降级为未检测到，不抛错', async () => {
    const facts = await inspectMachine({
      locate: async () => null,
      run: async () => failRun(),
    });
    expect(facts.gpu.detected).toBe(false);
    expect(facts.gpu.vramGb).toBe(0);
  });

  it('命令执行失败时降级为未检测到，不抛错', async () => {
    const facts = await inspectMachine({
      locate: async () => 'nvidia-smi',
      run: async () => failRun(),
    });
    expect(facts.gpu.detected).toBe(false);
  });
});

describe('recommendTier · 图生视频 Wan2.1-I2V-1.3B', () => {
  it('12GB 显存 full，可跑 720p', () => {
    const r = recommendTier(machine({ gpu: { detected: true, name: 'x', vramGb: 12, driverVersion: '', source: 'nvidia-smi' } }), 'image-i2v-wan13b');
    expect(r.meets).toBe(true);
    expect(r.tier).toBe('full');
    expect(r.suggestions.join('')).toContain('720p');
  });

  it('8GB 显存 usable', () => {
    const r = recommendTier(machine({ gpu: { detected: true, name: 'x', vramGb: 8, driverVersion: '', source: 'nvidia-smi' } }), 'image-i2v-wan13b');
    expect(r.meets).toBe(true);
    expect(r.tier).toBe('usable');
  });

  it('6GB 显存 degraded（量化版）', () => {
    const r = recommendTier(machine({ gpu: { detected: true, name: 'x', vramGb: 6, driverVersion: '', source: 'nvidia-smi' } }), 'image-i2v-wan13b');
    expect(r.meets).toBe(true);
    expect(r.tier).toBe('degraded');
    expect(r.suggestions.join('')).toContain('量化');
  });

  it('无显卡 insufficient，并建议云端', () => {
    const r = recommendTier(machine({ gpu: { detected: false, name: '', vramGb: 0, driverVersion: '', source: 'none' } }), 'image-i2v-wan13b');
    expect(r.meets).toBe(false);
    expect(r.tier).toBe('insufficient');
    expect(r.suggestions.join('')).toContain('云端');
  });

  it('显存够但磁盘不足仍提示', () => {
    const r = recommendTier(machine({ diskFreeBytes: 5 * 1024 ** 3 }), 'image-i2v-wan13b');
    expect(r.reasons.join('')).toContain('磁盘');
  });
});

describe('recommendTier · 图生视频 LTX-Video 2B', () => {
  it('12GB 显存 full，速度快', () => {
    const r = recommendTier(machine({ gpu: { detected: true, name: 'x', vramGb: 12, driverVersion: '', source: 'nvidia-smi' } }), 'image-i2v-ltx2b');
    expect(r.meets).toBe(true);
    expect(r.tier).toBe('full');
    expect([...r.reasons, ...r.suggestions].join('')).toContain('20-40 秒');
  });
  it('8GB 显存 usable', () => {
    const r = recommendTier(machine({ gpu: { detected: true, name: 'x', vramGb: 8, driverVersion: '', source: 'nvidia-smi' } }), 'image-i2v-ltx2b');
    expect(r.meets).toBe(true);
    expect(r.tier).toBe('usable');
  });
  it('6GB 显存 degraded（GGUF + offload）—— Wan 跑不动但 LTX 能跑', () => {
    const wan = recommendTier(machine({ gpu: { detected: true, name: 'x', vramGb: 6, driverVersion: '', source: 'nvidia-smi' } }), 'image-i2v-wan13b');
    const ltx = recommendTier(machine({ gpu: { detected: true, name: 'x', vramGb: 6, driverVersion: '', source: 'nvidia-smi' } }), 'image-i2v-ltx2b');
    expect(wan.tier).toBe('degraded');
    expect(ltx.tier).toBe('degraded');
    expect(ltx.suggestions.join('')).toContain('GGUF');
  });
  it('无显卡 insufficient', () => {
    const r = recommendTier(machine({ gpu: { detected: false, name: '', vramGb: 0, driverVersion: '', source: 'none' } }), 'image-i2v-ltx2b');
    expect(r.meets).toBe(false);
    expect(r.suggestions.join('')).toContain('云端');
  });
});

describe('recommendTier · 本地代码/业务模型', () => {
  it('32GB 内存 full', () => {
    const r = recommendTier(machine(), 'llm-code');
    expect(r.meets).toBe(true);
    expect(r.tier).toBe('full');
  });

  it('16GB 内存 usable', () => {
    const r = recommendTier(machine({ totalMemoryBytes: 16 * 1024 ** 3 }), 'llm-code');
    expect(r.tier).toBe('usable');
    expect(r.suggestions.join('').toLowerCase()).toContain('7b');
  });

  it('4GB 内存 insufficient', () => {
    const r = recommendTier(machine({ totalMemoryBytes: 4 * 1024 ** 3 }), 'llm-code');
    expect(r.meets).toBe(false);
  });
});

describe('formatHardwareHint', () => {
  it('含关键数字 8GB+ 显存', () => {
    const m = machine({ gpu: { detected: false, name: '', vramGb: 0, driverVersion: '', source: 'none' } });
    const r = recommendTier(m, 'image-i2v-wan13b');
    expect(formatHardwareHint(r, m)).toContain('8GB+ 显存');
  });
});
