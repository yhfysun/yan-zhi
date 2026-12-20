/**
 * 工具分支接线测试（2026-12-20）：源码锚点 + 纯函数真跑。
 *
 * 为什么不直接 require api-tool-executor：它 import db / electron / 一堆服务，vitest 里起不来。
 * 所以：① 用锚点钉唯一实现（wantsComfyui / comfyuiGuard 调用点），
 *      ② 门禁「不达标不提交」由 hardware-probe 纯函数真跑保证（见 hardware-probe.test.ts），
 *      ③ 哨兵式源码断言：guard 调用必须出现在 submitWorkflow 之前。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { recommendTier, type MachineFacts } from '../src/services/hardware-probe.js';

const ROOT = path.resolve(__dirname, '../../..');
const executorSrc = readFileSync(path.join(ROOT, 'apps/server/src/mcp/api-tool-executor.ts'), 'utf-8');
const mediaToolSrc = readFileSync(path.join(ROOT, 'packages/core/src/tool/builtin/api-tools/media.ts'), 'utf-8');

function machine(overrides: Partial<MachineFacts> = {}): MachineFacts {
  return {
    platform: 'win32', arch: 'x64', cpuCount: 8,
    totalMemoryBytes: 16 * 1024 ** 3, freeMemoryBytes: 8 * 1024 ** 3, diskFreeBytes: 200 * 1024 ** 3,
    gpu: { detected: false, name: '', vramGb: 0, driverVersion: '', source: 'none' },
    detectedAt: 1, ...overrides,
  };
}

describe('工具 schema 暴露 engine 选项', () => {
  it('api_image_generate 有 engine enum', () => {
    const idx = mediaToolSrc.indexOf("name: 'api_image_generate'");
    const segment = mediaToolSrc.slice(idx, idx + 2500);
    expect(segment).toContain("enum: ['cloud', 'comfyui']");
  });
  it('api_video_generate 有 engine enum 和 videoModel', () => {
    const idx = mediaToolSrc.indexOf("name: 'api_video_generate'");
    const segment = mediaToolSrc.slice(idx, idx + 3500);
    expect(segment).toContain("enum: ['cloud', 'comfyui']");
    expect(segment).toContain("enum: ['auto', 'wan1.3b', 'ltx2b']");
  });
});

describe('executor 接线（唯一实现锚点）', () => {
  it('两个工具 case 都走 wantsComfyui 分支', () => {
    expect(executorSrc).toContain("if (wantsComfyui(args)) return await mediaGenerateImageComfyui(args, conversationId);");
    expect(executorSrc).toContain("if (wantsComfyui(args)) return await mediaGenerateVideoComfyui(args, conversationId);");
  });

  it('wantsComfyui 唯一判据', () => {
    expect(executorSrc).toMatch(/function wantsComfyui\(args[^)]*\): boolean \{[\s\S]{0,200}===\s*'comfyui'/);
  });

  it('哨兵：comfyui 分支中 guard 调用在 submitWorkflow 之前（不达标不提交）', () => {
    const imgIdx = executorSrc.indexOf('async function mediaGenerateImageComfyui');
    const vidIdx = executorSrc.indexOf('async function mediaGenerateVideoComfyui');
    expect(imgIdx).toBeGreaterThan(-1);
    expect(vidIdx).toBeGreaterThan(imgIdx);
    const imgFn = executorSrc.slice(imgIdx, vidIdx);
    const guardAt = imgFn.indexOf('comfyuiGuard(');
    const submitAt = imgFn.indexOf('submitWorkflow(');
    expect(guardAt).toBeGreaterThan(-1);
    expect(submitAt).toBeGreaterThan(-1);
    expect(guardAt).toBeLessThan(submitAt);
  });

  it('api_video_status 有 comfyui 补查分支（超时不丢任务）', () => {
    const statusIdx = executorSrc.indexOf('async function mediaVideoStatus');
    const statusSeg = executorSrc.slice(statusIdx, statusIdx + 1200);
    expect(statusSeg).toContain("taskId.startsWith('comfyui-')");
    expect(statusSeg).toContain('pollWorkflow(rawId');
    // 生视频超时返回 comfyui- 前缀 taskId
    expect(executorSrc).toContain("taskId: `comfyui-${promptId}`");
  });

  it('运动调参 videoStrength/videoCfg/videoSteps 透传到工作流', () => {
    const vidIdx = executorSrc.indexOf('async function mediaGenerateVideoComfyui');
    const vidSeg = executorSrc.slice(vidIdx, executorSrc.indexOf('function wantsComfyui'));
    expect(vidSeg).toContain("num(args, 'videoStrength'");
    expect(vidSeg).toContain("num(args, 'videoCfg'");
    expect(vidSeg).toContain("num(args, 'videoSteps'");
    // 只有显式传了才覆盖默认值（tuning 空对象不展开键）
    expect(vidSeg).toContain('...(strength > 0');
  });

  it('engine_status / engine_models 白名单都含 comfyui（两处同步）', () => {
    const statusIdx = executorSrc.indexOf("if (op === 'engine_status')");
    const statusSeg = executorSrc.slice(statusIdx, statusIdx + 800);
    expect(statusSeg).toContain("'comfyui'");
    const modelsIdx = executorSrc.indexOf("if (op === 'engine_models')");
    const modelsSeg = executorSrc.slice(modelsIdx, modelsIdx + 600);
    expect(modelsSeg).toContain("'comfyui'");
  });

  it('所有 ComfyUI HTTP 调用集中在 client（分支不自己 fetch）', () => {
    const imgIdx = executorSrc.indexOf('async function mediaGenerateImageComfyui');
    const vidIdx = executorSrc.indexOf('async function mediaGenerateVideoComfyui');
    const nextFn = executorSrc.indexOf('async function mediaGenerateImage(', vidIdx);
    const branches = executorSrc.slice(imgIdx, nextFn);
    expect(branches).not.toMatch(/\bfetch\(/);
    expect(branches).toContain('submitWorkflow(');
    expect(branches).toContain('pollWorkflow(');
    expect(branches).toContain('fetchOutput(');
  });
});

describe('门禁判定真跑（不达标 → 不提交）', () => {
  it('无显卡机器图生视频判定不满足', () => {
    const r = recommendTier(machine(), 'image-i2v-wan13b');
    expect(r.meets).toBe(false);
    // 真实 executor 里 comfyuiGuard 见此结果即 fail，不会走到 submitWorkflow
  });
  it('12GB 显卡机器图生视频判定满足', () => {
    const r = recommendTier(machine({
      gpu: { detected: true, name: 'RTX', vramGb: 12, driverVersion: '', source: 'nvidia-smi' },
    }), 'image-i2v-wan13b');
    expect(r.meets).toBe(true);
  });
});
