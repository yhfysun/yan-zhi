// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { enableContinuousFocus, rearCameraConstraints, tapPointInVideo, triggerSingleFocus } from './camera-focus';

function fakeStream(caps: Record<string, unknown>, apply = vi.fn().mockResolvedValue(undefined)) {
  const track = { getCapabilities: () => caps, applyConstraints: apply };
  return { stream: { getVideoTracks: () => [track] } as unknown as MediaStream, apply };
}

describe('camera-focus 扫码对焦增强', () => {
  it('取流约束请求后置 720p 与连续对焦', () => {
    const c = rearCameraConstraints() as any;
    expect(c.facingMode).toEqual({ ideal: 'environment' });
    expect(c.width).toEqual({ ideal: 1280 });
    expect(c.height).toEqual({ ideal: 720 });
    expect(c.advanced?.[0]?.focusMode).toBe('continuous');
  });

  it('按设备 capabilities 选择连续对焦模式并 applyConstraints', async () => {
    const { stream, apply } = fakeStream({ focusMode: ['single-shot', 'continuous'] });
    await expect(enableContinuousFocus(stream)).resolves.toBe('continuous');
    expect(apply).toHaveBeenCalledWith({ focusMode: 'continuous' });
  });

  it('设备只支持 single-shot 时使用有效枚举，不发送不存在的 auto', async () => {
    const { stream, apply } = fakeStream({ focusMode: ['single-shot'] });
    await expect(enableContinuousFocus(stream)).resolves.toBe('single-shot');
    expect(apply).toHaveBeenCalledWith({ focusMode: 'single-shot' });
    expect(JSON.stringify(apply.mock.calls)).not.toContain('"auto"');
  });

  it('点按保持 continuous 并更新兴趣点，避免 Chromium 把 single-shot 预览切换当空操作', async () => {
    const { stream, apply } = fakeStream({ focusMode: ['single-shot', 'continuous'], pointsOfInterest: [true] });
    await expect(triggerSingleFocus(stream, { x: 1.5, y: -0.2 })).resolves.toBe(true);
    expect(apply).toHaveBeenCalledWith({
      focusMode: 'continuous',
      pointsOfInterest: [{ x: 1, y: 0 }],
    });
    expect(JSON.stringify(apply.mock.calls)).not.toContain('single-shot');
  });

  it('标准约束被旧 WebView 拒绝时回退 advanced 写法', async () => {
    const apply = vi.fn()
      .mockRejectedValueOnce(new Error('unsupported'))
      .mockResolvedValueOnce(undefined);
    const { stream } = fakeStream({ focusMode: ['continuous'] }, apply);
    await expect(enableContinuousFocus(stream)).resolves.toBe('continuous');
    expect(apply).toHaveBeenNthCalledWith(1, { focusMode: 'continuous' });
    expect(apply).toHaveBeenNthCalledWith(2, { advanced: [{ focusMode: 'continuous' }] });
  });

  it('所有对焦约束都被拒绝时返回空，界面可显示真实降级提示', async () => {
    const apply = vi.fn().mockRejectedValue(new Error('overconstrained'));
    const { stream } = fakeStream({ focusMode: ['continuous'] }, apply);
    await expect(enableContinuousFocus(stream)).resolves.toBe('');
    expect(await triggerSingleFocus(stream)).toBe(false);
  });

  it('浏览器表面接受约束但 settings 仍不是 continuous 时，不误报对焦成功', async () => {
    const track = {
      getCapabilities: () => ({ focusMode: ['continuous'] }),
      applyConstraints: vi.fn().mockResolvedValue(undefined),
      getSettings: () => ({ focusMode: 'manual' }),
    };
    const stream = { getVideoTracks: () => [track] } as unknown as MediaStream;
    await expect(enableContinuousFocus(stream)).resolves.toBe('');
  });

  it('applyConstraints 本身卡住时也不会拖死取流后的扫码循环', async () => {
    vi.useFakeTimers();
    try {
      const apply = vi.fn(() => new Promise<void>(() => undefined));
      const { stream } = fakeStream({ focusMode: ['continuous'] }, apply);
      const pending = enableContinuousFocus(stream);
      await vi.advanceTimersByTimeAsync(1800);
      await expect(pending).resolves.toBe('');
    } finally {
      vi.useRealTimers();
    }
  });

  it('tapPointInVideo 把点击坐标归一化，并按 object-fit: cover 反算被裁掉的区域', () => {
    const video = {
      videoWidth: 1920,
      videoHeight: 1080,
      getBoundingClientRect: () => ({ left: 100, top: 50, width: 200, height: 200 }),
    } as unknown as HTMLVideoElement;
    expect(tapPointInVideo({ clientX: 200, clientY: 150 } as MouseEvent, video)).toEqual({ x: 0.5, y: 0.5 });
    expect(tapPointInVideo({ clientX: 100, clientY: 150 } as MouseEvent, video)).toEqual({ x: 0.21875, y: 0.5 });
    expect(tapPointInVideo({ clientX: 300, clientY: 150 } as MouseEvent, video)).toEqual({ x: 0.78125, y: 0.5 });
  });
});
