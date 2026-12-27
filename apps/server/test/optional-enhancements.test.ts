// 可选增强回归（2026-12-27）：分包节省估算 / 壳端能力桥补齐 / 独立隔离执行 worker。
import { describe, expect, it } from 'vitest';
import { EventEmitter } from 'node:events';
import { db } from '../src/db';
import { computeContractorSavings } from '../src/services/contractor-savings';
import {
  DEVICE_BRIDGE_TOOLS, MODE_SHELL_BRIDGE_MATRIX, shellBridgeCoverage, deviceBridgeRequirements,
} from '../src/services/device-execution';
import { hostedToolHardDenyReason } from '../src/execution-profile';
import {
  buildIsolatedWorkerDockerArgs, validateIsolatedWorkerJob, runIsolatedWorkerJob,
  ISOLATED_WORKER_LIMITS, type IsolatedWorkerStatus,
} from '../src/services/isolated-exec-worker';

const uid = `optional-${Date.now()}`;

function insertUsage(row: {
  id: string; conv: string; model: string; source: string; tokens: number; cost: number; at?: number;
}) {
  db.prepare(
    `INSERT INTO usage_event
      (id, conversation_id, user_id, model_id, source, kind, input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, cost_cny, created_at)
     VALUES (?, ?, ?, ?, ?, 'token', ?, 0, 0, 0, ?, ?)`,
  ).run(row.id, row.conv, uid, row.model, row.source, row.tokens, row.cost, row.at ?? Date.now());
}

describe('网关账单 · 分包节省估算', () => {
  it('子任务按主模型均价折算，节省 = 估算 - 实际', () => {
    const conv = `conv-savings-${Date.now()}`;
    // 主模型：1000 tokens / ¥1.0 → 均价 ¥0.001/token
    insertUsage({ id: `${conv}-main-1`, conv, model: 'expensive-pro', source: 'main', tokens: 600, cost: 0.6 });
    insertUsage({ id: `${conv}-main-2`, conv, model: 'expensive-pro', source: 'summary', tokens: 400, cost: 0.4 });
    // 子任务：2000 tokens / 实际 ¥0.2；按主模型均价应 ¥2.0 → 节省 ¥1.8
    insertUsage({ id: `${conv}-sub-1`, conv, model: 'cheap-mini', source: 'sub_agent', tokens: 2000, cost: 0.2 });

    const summary = computeContractorSavings({ userId: uid, conversationId: conv });
    expect(summary.subAgentCalls).toBe(1);
    expect(summary.subAgentTokens).toBe(2000);
    expect(summary.actualCny).toBeCloseTo(0.2, 6);
    expect(summary.hypotheticalCny).toBeCloseTo(2, 6);
    expect(summary.savedCny).toBeCloseTo(1.8, 6);
    expect(summary.mainModels).toContain('expensive-pro');
  });

  it('无子任务时返回零；无主模型价格时不虚报节省', () => {
    const conv = `conv-nosub-${Date.now()}`;
    insertUsage({ id: `${conv}-m`, conv, model: 'm1', source: 'main', tokens: 100, cost: 0.1 });
    const none = computeContractorSavings({ userId: uid, conversationId: conv });
    expect(none.subAgentCalls).toBe(0);
    expect(none.savedCny).toBe(0);

    const conv2 = `conv-noprice-${Date.now()}`;
    insertUsage({ id: `${conv2}-sub`, conv: conv2, model: 'cheap', source: 'sub_agent', tokens: 500, cost: 0.05 });
    const noPrice = computeContractorSavings({ userId: uid, conversationId: conv2 });
    expect(noPrice.subAgentCalls).toBe(1);
    expect(noPrice.savedCny).toBe(0);
    expect(noPrice.hypotheticalCny).toBeCloseTo(0.05, 6);
  });
});

describe('壳端能力桥补齐', () => {
  it('补齐小说/音乐/媒体运行时安装/嵌入式串口工具映射', () => {
    expect(deviceBridgeRequirements('music_generate')).toEqual(['filesystem', 'shell']);
    expect(deviceBridgeRequirements('media_install_ffmpeg')).toEqual(['shell']);
    expect(deviceBridgeRequirements('serial_list')).toEqual(['shell']);
    expect(deviceBridgeRequirements('novel_tuiwen')).toEqual(['filesystem', 'shell']);
    expect(DEVICE_BRIDGE_TOOLS.flash_firmware).toEqual(['filesystem', 'shell']);
  });

  it('覆盖矩阵包含全部本地模式，未覆盖清单为空', () => {
    const coverage = shellBridgeCoverage();
    expect(coverage.uncovered).toEqual([]);
    for (const mode of ['development', 'office', 'clip', 'design', 'game', 'embedded', 'novel', 'learning']) {
      expect(MODE_SHELL_BRIDGE_MATRIX[mode]).toBeTruthy();
    }
    expect(coverage.toolCount).toBeGreaterThan(60);
  });

  it('托管网络版：壳声明能力后可放行桥接工具，未声明则硬拒绝', () => {
    expect(hostedToolHardDenyReason('serial_list', 'hosted_network', {
      deviceCapabilities: { shell: true },
    })).toBeNull();
    const denied = hostedToolHardDenyReason('serial_list', 'hosted_network', {});
    expect(denied).toContain('serial_list');
    expect(denied).toContain('本机壳');
  });
});

describe('独立隔离执行 worker', () => {
  it('默认未启用时 fail-closed，不退回宿主进程', async () => {
    const result = await runIsolatedWorkerJob({
      userId: uid, runtime: 'node', script: 'console.log(1)',
    }, { status: { enabled: false, dockerAvailable: true, image: 'node:22-bookworm-slim', reason: '未启用' } });
    expect(result.ok).toBe(false);
    expect(result.error).toContain('未启用');
  });

  it('参数校验与 Docker 隔离参数：无网络 / 非 root / 只读根 / 资源配额 / 仅挂载作业目录', () => {
    expect(validateIsolatedWorkerJob({ userId: uid, runtime: 'ruby', script: 'x' }).ok).toBe(false);
    expect(validateIsolatedWorkerJob({ userId: uid, runtime: 'node', script: '' }).ok).toBe(false);
    const big = validateIsolatedWorkerJob({ userId: uid, runtime: 'node', script: 'x'.repeat(ISOLATED_WORKER_LIMITS.maxScriptBytes + 1) });
    expect(big.ok).toBe(false);
    const ok = validateIsolatedWorkerJob({ userId: uid, runtime: 'python', script: 'print(1)', timeoutMs: 999999 });
    expect(ok.ok && ok.timeoutMs).toBe(ISOLATED_WORKER_LIMITS.maxTimeoutMs);

    const args = buildIsolatedWorkerDockerArgs({
      workspaceDir: '/tmp/job', runtime: 'node', image: 'node:22-bookworm-slim', scriptName: 'job.mjs', timeoutSec: 60,
    });
    expect(args).toContain('--network');
    expect(args[args.indexOf('--network') + 1]).toBe('none');
    expect(args).toContain('--read-only');
    expect(args[args.indexOf('--user') + 1]).toBe('65534:65534');
    expect(args).toContain('--cap-drop');
    expect(args).toContain('ALL');
    expect(args).toContain('--pids-limit');
    expect(args).toContain('--memory');
    expect(args.join(' ')).toContain('/tmp/job:/workspace:rw');
    expect(args[args.length - 1]).toBe('job.mjs');
  });

  it('启用且 Docker 可用时在独立容器内执行并返回结果', async () => {
    const status: IsolatedWorkerStatus = {
      enabled: true, dockerAvailable: true, image: 'node:22-bookworm-slim', reason: 'ok',
    };
    let capturedArgs: string[] = [];
    const fakeSpawn = ((_cmd: string, args: string[]) => {
      capturedArgs = args;
      const child = new EventEmitter() as any;
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.kill = () => true;
      setImmediate(() => {
        child.stdout.emit('data', Buffer.from('hello from container'));
        child.emit('close', 0);
      });
      return child;
    }) as any;
    const result = await runIsolatedWorkerJob({
      userId: uid, runtime: 'node', script: 'console.log("hi")', timeoutMs: 5000,
    }, { status, dockerPath: 'docker', spawnImpl: fakeSpawn });
    expect(result.ok).toBe(true);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('hello from container');
    expect(capturedArgs).toContain('--network');
    expect(capturedArgs[capturedArgs.indexOf('--network') + 1]).toBe('none');
    expect(capturedArgs).toContain('--read-only');
  });
});
