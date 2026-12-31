/**
 * 运行时上下文格式测试（2026-12-31）。
 *
 * ★ 钉住新 `background-job` kind 的包装语义：机器后台任务事件的正文只能以
 *   「系统事件、别当用户发言、别复述元数据」的姿态进模型上下文 —— 这是
 *   "后台任务唤醒不再污染聊天流"（用户实报）的最后一道护栏。
 */
import { describe, expect, it } from 'vitest';
import {
  formatRuntimeContextUpdate,
  pushRuntimeContextUpdate,
} from '../src/services/runtime-context.js';

describe('runtime-context：background-job 包装', () => {
  it('★ 用专属「后台任务事件」标题，不是「用户要求」；并明令不当用户消息、不复述元数据', () => {
    const text = formatRuntimeContextUpdate({
      id: 'ctx_1', kind: 'background-job', label: '后台任务完成',
      content: '[后台任务完成]\njobId: job_bg_1\n产物:\n- D:/downloads/setup.zip',
      createdAt: 1,
    });
    expect(text).toContain('【后台任务事件：后台任务完成】');
    expect(text, '机器事件不是用户发言').toContain('非用户发言');
    expect(text).toContain('不要复述本段元数据');
    expect(text).toContain('job_bg_1');
  });

  it('emphasize-text 仍走「运行时约束强调」包装（既有行为不变）', () => {
    const text = formatRuntimeContextUpdate({
      id: 'ctx_2', kind: 'emphasize-text', content: '回复保持极简', createdAt: 1,
    });
    expect(text).toContain('【运行时约束强调】');
    expect(text).toContain('用户要求');
  });

  it('★ background-job 同样受 clientId 幂等与 4000 字截断约束', () => {
    const state = { updates: [], keys: new Set<string>() };
    const first = pushRuntimeContextUpdate(state, {
      kind: 'background-job', content: 'x'.repeat(5000), clientId: 'wake:j1:1',
    });
    expect(first.result.status).toBe('queued');
    expect(first.update!.content.length, '超长正文截断到 4000').toBe(4000);

    const dup = pushRuntimeContextUpdate(state, {
      kind: 'background-job', content: 'y', clientId: 'wake:j1:1',
    });
    expect(dup.result.status).toBe('queued');
    expect(dup.result.duplicate).toBe(true);
    expect(state.updates.length).toBe(1);
  });
});
