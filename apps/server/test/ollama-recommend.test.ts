/**
 * Ollama 硬件推荐层测试（2026-12-20）：源码断言 + 分档纯函数真跑。
 * 架构不变，只在市场列表加 recommendation / hardwareFit；不重构市场。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { recommendTier, type MachineFacts } from '../src/services/hardware-probe.js';

const ROOT = path.resolve(__dirname, '../../..');
const ollamaSrc = readFileSync(path.join(ROOT, 'apps/server/src/services/ollama.ts'), 'utf-8');

function machine(ramGb: number, vramGb = 0): MachineFacts {
  return {
    platform: 'win32', arch: 'x64', cpuCount: 8,
    totalMemoryBytes: ramGb * 1024 ** 3, freeMemoryBytes: ramGb * 1024 ** 3 / 2, diskFreeBytes: 200 * 1024 ** 3,
    gpu: vramGb > 0
      ? { detected: true, name: 'RTX', vramGb, driverVersion: '', source: 'nvidia-smi' }
      : { detected: false, name: '', vramGb: 0, driverVersion: '', source: 'none' },
    detectedAt: 1,
  };
}

describe('Ollama 市场接线', () => {
  it('market 返回附带 hardware 摘要', () => {
    expect(ollamaSrc).toContain('hardware: { ramGb: hw.ramGb, vramGb: hw.vramGb, tier: hw.tier.tier');
  });
  it('每个模型带 hardwareFit 标记', () => {
    expect(ollamaSrc).toContain('hardwareFit: { fits: fit.fits && hw.tier.meets');
  });
  it('硬件推荐缓存 60s（避免频繁 spawn nvidia-smi）', () => {
    expect(ollamaSrc).toContain('now - hardwareRecCache.at < 60_000');
  });
  it('补了代码专精模型', () => {
    expect(ollamaSrc).toContain("key: 'qwen2.5-coder:7b'");
    expect(ollamaSrc).toContain("key: 'qwen2.5-coder:1.5b'");
  });
  it('复用 hardware-probe 单一判定（不另写分档）', () => {
    expect(ollamaSrc).toContain("import { inspectMachine, recommendTier, type TierResult } from './hardware-probe.js'");
  });
});

describe('本地代码模型分档真跑', () => {
  it('32GB 内存 full', () => {
    expect(recommendTier(machine(32), 'llm-code').tier).toBe('full');
  });
  it('16GB 内存 usable', () => {
    expect(recommendTier(machine(16), 'llm-code').tier).toBe('usable');
  });
  it('4GB 内存 insufficient', () => {
    expect(recommendTier(machine(4), 'llm-code').meets).toBe(false);
  });
});
